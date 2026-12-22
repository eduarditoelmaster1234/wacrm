import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  accountId: "acct-1",
  filters: [] as Array<[string, unknown]>,
  patch: null as Record<string, unknown> | null,
  deletes: 0,
  exists: true,
}));

vi.mock("@/lib/auth/account", () => ({
  requireRole: async () => ({
    supabase: {},
    userId: "user-1",
    accountId: h.accountId,
    role: "admin",
    account: { id: h.accountId, name: "Acme" },
  }),
  toErrorResponse: (err: unknown) => ({
    status: 500,
    json: async () => ({ error: (err as Error).message }),
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: () => {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({
          data: h.exists
            ? {
                id: "3f1c9d2e-4b5a-4c6d-8e7f-0a1b2c3d4e5f",
                account_id: h.accountId,
                phone_number_id: "111",
                is_archived: false,
              }
            : null,
          error: null,
        }),
        update: (patch: Record<string, unknown>) => {
          h.patch = patch;
          return b;
        },
        delete: () => {
          h.deletes += 1;
          return b;
        },
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ error: null }),
      };
      b.eq = (column: string, value: unknown) => {
        h.filters.push([column, value]);
        return b;
      };
      return b;
    },
  }),
}));

import { POST } from "./route";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const LINE_ID = "3f1c9d2e-4b5a-4c6d-8e7f-0a1b2c3d4e5f";

beforeEach(() => {
  __resetRateLimitForTests();
  h.filters = [];
  h.patch = null;
  h.deletes = 0;
  h.exists = true;
});

describe("POST /api/lines/[id]/archive", () => {
  it("archives logically without deleting the line or its history", async () => {
    const res = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: LINE_ID }),
    });
    expect(res.status).toBe(200);
    expect(h.deletes).toBe(0);
    expect(h.patch).toMatchObject({ is_archived: true });
    expect(typeof h.patch?.archived_at).toBe("string");
    expect(h.filters).toContainEqual(["account_id", "acct-1"]);
  });

  it("never updates a line from another account (404)", async () => {
    h.exists = false;
    const res = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: LINE_ID }),
    });
    expect(res.status).toBe(404);
    expect(h.patch).toBeNull();
  });

  it("rejects malformed line ids", async () => {
    const res = await POST(new Request("http://localhost", { method: "POST" }), {
      params: Promise.resolve({ id: "../other" }),
    });
    expect(res.status).toBe(400);
    expect(h.patch).toBeNull();
  });
});
