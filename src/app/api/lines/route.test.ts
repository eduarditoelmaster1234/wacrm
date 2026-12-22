import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  role: "admin",
  accountId: "acct-1",
  lines: [] as Row[],
  stats: [] as Row[],
  claimed: null as Row | null,
  inserted: [] as Row[],
  insertError: null as { code?: string; message: string } | null,
  metaCalls: [] as string[],
}));

vi.mock("@/lib/auth/account", () => {
  class UnauthorizedError extends Error {
    status = 401;
  }
  class ForbiddenError extends Error {
    status = 403;
  }
  const rank: Record<string, number> = { owner: 4, admin: 3, agent: 2, viewer: 1 };
  return {
    UnauthorizedError,
    ForbiddenError,
    requireRole: async (min: string) => {
      if ((rank[h.role] ?? 0) < (rank[min] ?? 0)) throw new ForbiddenError();
      return {
        supabase: {
          rpc: async () => ({ data: h.stats, error: null }),
          from: (table: string) => ({
            select: () => ({
              eq: () => ({
                then: (resolve: (value: unknown) => unknown) =>
                  resolve({
                    data: table === "whatsapp_config" ? h.lines : [],
                    error: null,
                  }),
              }),
            }),
          }),
        },
        userId: "user-1",
        accountId: h.accountId,
        role: h.role,
        account: { id: h.accountId, name: "Acme" },
      };
    },
    toErrorResponse: (err: unknown) => {
      const status = (err as { status?: number }).status ?? 500;
      return {
        status,
        json: async () => ({ error: (err as Error).message }),
      };
    },
  };
});

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table !== "whatsapp_config") throw new Error(`unexpected table ${table}`);
      const state: { filters: Array<[string, unknown]>; mode: string } = {
        filters: [],
        mode: "select",
      };
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          state.filters.push([column, value]);
          return builder;
        },
        maybeSingle: async () => {
          if (state.filters.some(([, value]) => value === "dup-phone")) {
            return { data: h.claimed, error: null };
          }
          return { data: h.claimed, error: null };
        },
        insert: (row: Row) => {
          state.mode = "insert";
          h.inserted.push(row);
          return builder;
        },
        single: async () => {
          if (h.insertError) return { data: null, error: h.insertError };
          const row = h.inserted[h.inserted.length - 1] ?? {};
          return {
            data: {
              ...row,
              id: "line-new",
              created_at: "2026-01-01T00:00:00.000Z",
              updated_at: "2026-01-01T00:00:00.000Z",
            },
            error: null,
          };
        },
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
  verifyPhoneNumber: vi.fn(async (args: { phoneNumberId: string }) => {
    h.metaCalls.push(`verify:${args.phoneNumberId}`);
    return {
      id: args.phoneNumberId,
      display_phone_number: "+1 555 0100",
      verified_name: "Acme Line",
      quality_rating: "GREEN",
    };
  }),
  listWabaPhoneNumbers: vi.fn(async (args: { wabaId: string }) => {
    h.metaCalls.push(`list:${args.wabaId}`);
    return [{ id: "111222333", display_phone_number: "+1 555 0100" }];
  }),
  registerPhoneNumber: vi.fn(async (args: { phoneNumberId: string }) => {
    h.metaCalls.push(`register:${args.phoneNumberId}`);
    return { success: true, alreadyRegistered: false };
  }),
  subscribeWabaToApp: vi.fn(async (args: { wabaId: string }) => {
    h.metaCalls.push(`subscribe:${args.wabaId}`);
    return { success: true };
  }),
  getPhoneNumberSyncInfo: vi.fn(),
  getSubscribedApps: vi.fn(async () => []),
}));

vi.mock("@/lib/contacts/dedupe", () => ({
  isUniqueViolation: (err: { code?: string } | null) => err?.code === "23505",
}));

import { GET, POST } from "./route";
import { __resetRateLimitForTests } from "@/lib/rate-limit";
import { encrypt } from "@/lib/whatsapp/encryption";

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/lines", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function lineRow(overrides: Row = {}): Row {
  return {
    id: "line-1",
    account_id: "acct-1",
    phone_number_id: "111222333",
    waba_id: "444555666",
    alias: "Ventas",
    status: "connected",
    connection_origin: "manual",
    quality_rating: "GREEN",
    is_archived: false,
    verify_token: "enc:verify",
    access_token: "enc:secret-token",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  __resetRateLimitForTests();
  h.role = "admin";
  h.accountId = "acct-1";
  h.lines = [];
  h.stats = [];
  h.claimed = null;
  h.inserted = [];
  h.insertError = null;
  h.metaCalls = [];
  vi.mocked(encrypt).mockClear();
});

describe("GET /api/lines", () => {
  it("lists multiple lines with real activity summary and pagination, never exposing tokens", async () => {
    h.lines = [
      lineRow({ id: "line-1" }),
      lineRow({
        id: "line-2",
        phone_number_id: "999",
        alias: "Soporte",
        quality_rating: "RED",
      }),
      lineRow({ id: "line-3", phone_number_id: "777", is_archived: true }),
    ];
    h.stats = [
      { line_id: "line-1", conversation_count: 3, last_message_at: "2026-05-01T10:00:00Z" },
    ];

    const res = await GET(
      new Request("http://localhost/api/lines?archived=active&pageSize=1&sort=activity"),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].id).toBe("line-1");
    expect(body.items[0].conversationCount).toBe(3);
    expect(body.pagination).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
    expect(body.summary).toMatchObject({
      total: 2,
      connected: 2,
      operational: 1,
      withProblems: 1,
      pendingReview: 0,
      archived: 1,
    });
    expect(JSON.stringify(body)).not.toContain("secret-token");
    expect(JSON.stringify(body)).not.toContain("enc:verify");
  });

  it("searches by alias, phone id, or WABA id and filters archived/status", async () => {
    h.lines = [
      lineRow({ id: "line-1", alias: "Ventas Norte" }),
      lineRow({ id: "line-2", alias: "Soporte", waba_id: "888", phone_number_id: "555" }),
      lineRow({ id: "line-3", alias: "Archivada", is_archived: true }),
    ];

    const search = await GET(
      new Request("http://localhost/api/lines?q=888&archived=active"),
    );
    expect((await search.json()).items.map((i: { id: string }) => i.id)).toEqual([
      "line-2",
    ]);

    const archived = await GET(
      new Request("http://localhost/api/lines?archived=archived"),
    );
    expect((await archived.json()).items.map((i: { id: string }) => i.id)).toEqual([
      "line-3",
    ]);
  });
});

describe("POST /api/lines (manual connection)", () => {
  it("rejects non-admin roles before any DB or Meta call", async () => {
    h.role = "agent";
    const res = await post({
      phone_number_id: "111222333",
      access_token: "token",
    });
    expect(res.status).toBe(403);
    expect(h.inserted).toHaveLength(0);
    expect(h.metaCalls).toHaveLength(0);
  });

  it("validates Meta ids and PINs with Zod before calling Meta", async () => {
    const res = await post({
      phone_number_id: "+1 555 0100",
      access_token: "token",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.field).toBe("phone_number_id");
    expect(h.metaCalls).toHaveLength(0);
  });

  it("refuses a phone_number_id already claimed by another account", async () => {
    h.claimed = { id: "line-other", account_id: "acct-2" };
    const res = await post({
      phone_number_id: "999999",
      access_token: "token",
    });
    expect(res.status).toBe(409);
    expect(h.metaCalls).toHaveLength(0);
  });

  it("verifies with Meta, encrypts secrets, subscribes/registers, and returns no token", async () => {
    const res = await post({
      alias: "Ventas",
      phone_number_id: "111222333",
      waba_id: "444555666",
      access_token: "raw-access-token",
      verify_token: "raw-verify-token",
      pin: "123456",
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.registered).toBe(true);
    expect(h.metaCalls).toEqual([
      "verify:111222333",
      "list:444555666",
      "register:111222333",
      "subscribe:444555666",
    ]);
    expect(h.inserted).toHaveLength(1);
    const row = h.inserted[0];
    expect(row).toMatchObject({
      account_id: "acct-1",
      user_id: "user-1",
      alias: "Ventas",
      phone_number_id: "111222333",
      waba_id: "444555666",
      connection_origin: "manual",
      access_token: "enc:raw-access-token",
      verify_token: "enc:raw-verify-token",
      status: "connected",
    });
    expect(encrypt).toHaveBeenCalledWith("raw-access-token");
    expect(encrypt).toHaveBeenCalledWith("raw-verify-token");
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("raw-access-token");
    expect(serialized).not.toContain("raw-verify-token");
    expect(serialized).not.toContain("enc:raw-access-token");
  });

  it("saves credentials but reports a registration failure without exposing the token", async () => {
    const meta = await import("@/lib/whatsapp/meta-api");
    vi.mocked(meta.registerPhoneNumber).mockRejectedValueOnce(
      Object.assign(new Error("PIN required"), { code: 133005, httpStatus: 400 }),
    );
    const res = await post({
      phone_number_id: "111222333",
      waba_id: "444555666",
      access_token: "raw-access-token",
      pin: "123456",
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(false);
    expect(body.registration_error).toBeTruthy();
    expect(h.inserted[0]).toMatchObject({ status: "disconnected" });
    expect(JSON.stringify(body)).not.toContain("raw-access-token");
  });
});
