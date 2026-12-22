import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActivityStat, RawLineRow } from "./server-utils";
import type { LineActivityStat } from "./types";

export { fetchAccountLines } from "@/lib/whatsapp/line-credentials";

function asArray<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") return [data as T];
  return [];
}

/**
 * One aggregation query for every line of the account. Falls back to a
 * single scoped conversations query if migration 073's RPC is not
 * installed yet (e.g. during a rolling deploy).
 */
export async function fetchActivityStats(
  supabase: SupabaseClient,
  accountId: string,
): Promise<Map<string, ActivityStat>> {
  const map = new Map<string, ActivityStat>();

  try {
    const { data, error } = await supabase.rpc("line_activity_stats", {
      p_account_id: accountId,
    });
    if (!error && Array.isArray(data)) {
      for (const row of data as LineActivityStat[]) {
        if (!row?.line_id) continue;
        map.set(row.line_id, {
          conversation_count: row.conversation_count,
          last_message_at: row.last_message_at ?? null,
        });
      }
      return map;
    }
  } catch {
    // fall through to the direct query below
  }

  try {
    const { data, error } = await supabase
      .from("conversations")
      .select("line_id, last_message_at")
      .eq("account_id", accountId);
    if (error || !data) return map;
    for (const row of asArray<{ line_id?: string | null; last_message_at?: string | null }>(
      data,
    )) {
      if (!row.line_id) continue;
      const current = map.get(row.line_id);
      const nextCount = Number(current?.conversation_count ?? 0) + 1;
      const nextLast =
        row.last_message_at &&
        (!current?.last_message_at || row.last_message_at > current.last_message_at)
          ? row.last_message_at
          : current?.last_message_at ?? null;
      map.set(row.line_id, {
        conversation_count: nextCount,
        last_message_at: nextLast,
      });
    }
  } catch {
    // Keep the empty map — the Lines screen still renders.
  }

  return map;
}

export async function loadOwnedLine(
  db: SupabaseClient,
  accountId: string,
  lineId: string,
  columns: string,
): Promise<RawLineRow | null> {
  try {
    const { data, error } = await db
      .from("whatsapp_config")
      .select(columns)
      .eq("id", lineId)
      .eq("account_id", accountId)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as RawLineRow;
  } catch {
    return null;
  }
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(1, limit), items.length || 1) },
    async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        results[index] = await worker(items[index], index);
      }
    },
  );
  await Promise.all(runners);
  return results;
}
