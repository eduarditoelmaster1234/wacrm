import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  role: "admin",
  claimed: null as Row | null,
  inserted: [] as Row[],
  meta: [] as string[],
}));

vi.mock("@/lib/auth/account", () => ({
  requireRole: async (min: string) => {
    if (h.role === "viewer" && min === "admin") {
      throw Object.assign(new Error("forbidden"), { status: 403 });
    }
    return {
      supabase: {
        rpc: async () => ({ data: [], error: null }),
        from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
      },
      userId: "user-1",
      accountId: "acct-1",
      role: h.role,
      account: { id: "acct-1", name: "Acme" },
    };
  },
  toErrorResponse: (err: unknown) => ({
    status: (err as { status?: number }).status ?? 500,
    json: async () => ({ error: (err as Error).message }),
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table !== "whatsapp_config") throw new Error(`unexpected table ${table}`);
      const filters: Array<[string, unknown]> = [];
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        maybeSingle: async () => ({ data: h.claimed, error: null }),
        single: async () => {
          const row = h.inserted[h.inserted.length - 1] ?? {};
          return {
            data: {
              ...row,
              id: "line-embedded",
              created_at: "2026-01-01T00:00:00.000Z",
              updated_at: "2026-01-01T00:00:00.000Z",
            },
            error: null,
          };
        },
        insert: (row: Row) => {
          h.inserted.push(row);
          return builder;
        },
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: [], error: null }),
      };
      return builder;
    },
  }),
}));

vi.mock("@/lib/whatsapp/encryption", () => ({
  encrypt: vi.fn((value: string) => `enc:${value}`),
  decrypt: vi.fn((value: string) => value.replace(/^enc:/, "")),
}));

vi.mock("@/lib/whatsapp/meta-api", () => ({
  exchangeEmbeddedSignupCode: vi.fn(async (args: { code: string; appId: string }) => {
    h.meta.push(`exchange:${args.appId}:${args.code}`);
    return { accessToken: "raw-business-token", expiresIn: null };
  }),
  getPhoneNumberSyncInfo: vi.fn(async () => {
    h.meta.push("sync");
    return {
      id: "111222333",
      display_phone_number: "+1 555 0100",
      verified_name: "Acme Embedded",
      quality_rating: "GREEN",
      status: "CONNECTED",
      name_status: "APPROVED",
      code_verification_status: "VERIFIED",
      whatsapp_business_manager_messaging_limit: "TIER_2K",
    };
  }),
  listWabaPhoneNumbers: vi.fn(async () => {
    h.meta.push("list");
    return [{ id: "111222333", display_phone_number: "+1 555 0100" }];
  }),
  subscribeWabaToApp: vi.fn(async () => {
    h.meta.push("subscribe");
  }),
  registerPhoneNumber: vi.fn(async () => {
    h.meta.push("register");
    return { success: true, alreadyRegistered: false };
  }),
  getBusinessPortfolioName: vi.fn(async () => {
    h.meta.push("business");
    return "Acme Portfolio";
  }),
  getSubscribedApps: vi.fn(async () => []),
}));

vi.mock("@/lib/contacts/dedupe", () => ({
  isUniqueViolation: () => false,
}));

import { POST } from "./route";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/lines/embedded/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const VALID = {
  code: "AQB-valid-authorization-code",
  phone_number_id: "111222333",
  waba_id: "444555666",
  business_id: "777888999",
  pin: "123456",
  alias: "Ventas",
};

beforeEach(() => {
  __resetRateLimitForTests();
  h.role = "admin";
  h.claimed = null;
  h.inserted = [];
  h.meta = [];
  vi.stubEnv("NEXT_PUBLIC_META_APP_ID", "123456");
  vi.stubEnv("NEXT_PUBLIC_META_CONFIG_ID", "config-1");
  vi.stubEnv("META_APP_SECRET", "single-app-secret");
  vi.stubEnv("META_EMBEDDED_APP_SECRET", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/lines/embedded/exchange", () => {
  it("returns a configuration-pending error when Meta public ids are absent", async () => {
    vi.stubEnv("NEXT_PUBLIC_META_CONFIG_ID", "");
    const res = await post(VALID);
    expect(res.status).toBe(503);
    expect(h.meta).toHaveLength(0);
    expect(h.inserted).toHaveLength(0);
  });

  it("exchanges the code on the server, verifies assets, subscribes, registers and stores encrypted credentials", async () => {
    const res = await post(VALID);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(h.meta).toEqual([
      "exchange:123456:AQB-valid-authorization-code",
      "sync",
      "list",
      "subscribe",
      "register",
      "business",
    ]);
    expect(h.inserted).toHaveLength(1);
    expect(h.inserted[0]).toMatchObject({
      account_id: "acct-1",
      user_id: "user-1",
      alias: "Ventas",
      phone_number_id: "111222333",
      waba_id: "444555666",
      business_portfolio_id: "777888999",
      business_portfolio_name: "Acme Portfolio",
      connection_origin: "embedded_signup",
      access_token: "enc:raw-business-token",
      status: "connected",
      display_phone_number: "+1 555 0100",
      verified_name: "Acme Embedded",
      quality_rating: "GREEN",
      meta_status: "CONNECTED",
      meta_name_status: "APPROVED",
      messaging_limit: "TIER_2K",
    });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("raw-business-token");
    expect(serialized).not.toContain("single-app-secret");
    expect(serialized).not.toContain("AQB-valid-authorization-code");
  });

  it("does not duplicate a phone number already claimed by another account", async () => {
    h.claimed = { id: "line-other", account_id: "acct-2" };
    const res = await post(VALID);
    expect(res.status).toBe(409);
    expect(h.inserted).toHaveLength(0);
  });

  it("forbids non-admin roles", async () => {
    h.role = "viewer";
    const res = await post(VALID);
    expect(res.status).toBe(403);
    expect(h.meta).toHaveLength(0);
  });
});
