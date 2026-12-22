import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  fetchAccountLines,
  pickDefaultLine,
  resolveAccountLine,
  resolveConversationLineId,
} from "./line-credentials";

interface Row {
  [key: string]: unknown;
}

function makeDb(tables: Record<string, Row[]>): SupabaseClient {
  return {
    from(table: string) {
      const rows = tables[table] ?? [];
      const filters: Array<(row: Row) => boolean> = [];
      let singleMode: "single" | "maybeSingle" | null = null;
      const run = () => {
        const matched = rows.filter((row) => filters.every((f) => f(row)));
        if (singleMode === "single") {
          return {
            data: matched.length === 1 ? matched[0] : null,
            error: matched.length === 1 ? null : { message: "not single" },
          };
        }
        if (singleMode === "maybeSingle") {
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched, error: null };
      };
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push((row) => row[column] === value);
          return builder;
        },
        maybeSingle: () => {
          singleMode = "maybeSingle";
          return Promise.resolve(run());
        },
        single: () => {
          singleMode = "single";
          return Promise.resolve(run());
        },
        then: (
          resolve: (value: { data: Row[]; error: null }) => unknown,
        ) => {
          const result = run();
          return resolve({
            data: Array.isArray(result.data) ? result.data : [],
            error: null,
          });
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

const LINES: Row[] = [
  {
    id: "line-archived",
    account_id: "acct-1",
    phone_number_id: "1",
    status: "connected",
    is_archived: true,
    created_at: "2025-01-01T00:00:00Z",
  },
  {
    id: "line-disconnected",
    account_id: "acct-1",
    phone_number_id: "2",
    status: "disconnected",
    is_archived: false,
    created_at: "2025-02-01T00:00:00Z",
  },
  {
    id: "line-connected",
    account_id: "acct-1",
    phone_number_id: "3",
    status: "connected",
    is_archived: false,
    created_at: "2025-03-01T00:00:00Z",
  },
  {
    id: "line-other-account",
    account_id: "acct-2",
    phone_number_id: "4",
    status: "connected",
    is_archived: false,
    created_at: "2025-01-01T00:00:00Z",
  },
];

describe("multi-line credentials resolution", () => {
  it("picks the oldest connected, non-archived line by default", () => {
    const picked = pickDefaultLine(
      LINES.filter((line) => line.account_id === "acct-1") as never,
    );
    expect(picked?.id).toBe("line-connected");
  });

  it("returns all lines for an account without relying on .single()", async () => {
    const rows = await fetchAccountLines(makeDb({ whatsapp_config: LINES }), "acct-1");
    expect(rows.map((row) => row.id)).toEqual([
      "line-archived",
      "line-disconnected",
      "line-connected",
    ]);
  });

  it("honours a preferred line from the conversation and enforces account ownership", async () => {
    const db = makeDb({ whatsapp_config: LINES });
    const preferred = await resolveAccountLine(db, "acct-1", "line-disconnected");
    expect(preferred?.id).toBe("line-disconnected");

    const foreign = await resolveAccountLine(
      db,
      "acct-1",
      "line-other-account",
    );
    expect(foreign?.id).toBe("line-connected");
  });

  it("reads the line id bound to a conversation", async () => {
    const db = makeDb({
      conversations: [{ id: "conv-1", account_id: "acct-1", line_id: "line-connected" }],
    });
    await expect(
      resolveConversationLineId(db, "acct-1", "conv-1"),
    ).resolves.toBe("line-connected");
    await expect(
      resolveConversationLineId(db, "acct-1", "missing"),
    ).resolves.toBeNull();
  });
});
