import type { SupabaseClient } from "@supabase/supabase-js";

export interface LineCredentialRow {
  id?: string;
  account_id?: string | null;
  user_id?: string | null;
  phone_number_id?: string | null;
  waba_id?: string | null;
  access_token?: string | null;
  verify_token?: string | null;
  status?: string | null;
  is_archived?: boolean | null;
  created_at?: string | null;
  registered_at?: string | null;
}

interface QueryResult<T> {
  data?: T | T[] | null;
  error?: { message?: string } | null;
}

function normalizeRows<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") return [data as T];
  return [];
}

function createdAtMs(value: unknown): number {
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Pick the account's default line without requiring a "primary" flag:
 * oldest connected, non-archived line; then oldest non-archived line.
 */
export function pickDefaultLine<T extends LineCredentialRow>(
  lines: readonly T[],
): T | null {
  if (lines.length === 0) return null;
  const sorted = [...lines].sort(
    (a, b) =>
      createdAtMs(a.created_at) - createdAtMs(b.created_at) ||
      String(a.id).localeCompare(String(b.id)),
  );
  const active = sorted.filter((line) => !line.is_archived);
  if (active.length === 0) return null;
  return active.find((line) => line.status === "connected") ?? active[0] ?? null;
}

async function trySingle<T>(
  builder: unknown,
  mode: "maybeSingle" | "single",
): Promise<T | null> {
  if (!builder || typeof builder !== "object") return null;
  const fn = (builder as Record<string, unknown>)[mode];
  if (typeof fn !== "function") return null;
  try {
    const result = (await (fn as () => Promise<QueryResult<T>>).call(
      builder,
    )) as QueryResult<T>;
    if (result?.error) return null;
    const rows = normalizeRows<T>(result?.data);
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

async function fetchLineRows<T extends LineCredentialRow>(
  db: SupabaseClient,
  accountId: string,
  columns: string,
): Promise<T[]> {
  let base: unknown;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    base = (db.from("whatsapp_config") as any)
      .select(columns)
      .eq("account_id", accountId);
  } catch {
    return [];
  }

  let rows: T[] = [];
  try {
    const result =
      base && typeof (base as PromiseLike<unknown>).then === "function"
        ? ((await base) as QueryResult<T>)
        : ((base as QueryResult<T>) ?? {});
    rows = normalizeRows<T>(result?.data);
  } catch {
    rows = [];
  }
  if (rows.length > 0) return rows;

  // Compatibility fallback for single-line query builders/tests. In
  // production the array query above is the path (no .single() call that
  // would throw PGRST116 once an account owns multiple lines). Prefer
  // `.single()` first because that's what the legacy config call sites
  // used and several test doubles model it separately.
  const one =
    (await trySingle<T>(base, "single")) ??
    (await trySingle<T>(base, "maybeSingle"));
  return one ? [one] : [];
}

/**
 * Load all line rows for an account (credentials included). Never return
 * this raw shape to the browser; use the Lines API serializer instead.
 */
export async function fetchAccountLines<T extends LineCredentialRow>(
  db: SupabaseClient,
  accountId: string,
  columns = "*",
): Promise<T[]> {
  return fetchLineRows<T>(db, accountId, columns);
}

/**
 * Resolve the line to use for an operation.
 *
 * A preferred line (from a conversation/message) always wins when it
 * belongs to the account, even if archived — that keeps replies on the
 * same line and never silently switches numbers. Without a preference,
 * fall back to the account's default active line.
 */
export async function resolveAccountLine<T extends LineCredentialRow>(
  db: SupabaseClient,
  accountId: string,
  preferredLineId?: string | null,
  columns = "*",
): Promise<T | null> {
  if (preferredLineId) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const byId = (db.from("whatsapp_config") as any)
        .select(columns)
        .eq("id", preferredLineId)
        .eq("account_id", accountId);
      const row =
        (await trySingle<T>(byId, "maybeSingle")) ??
        (await trySingle<T>(byId, "single"));
      if (row) return row;
    } catch {
      // fall through to the account default
    }
  }

  const rows = await fetchLineRows<T>(db, accountId, columns);
  return pickDefaultLine(rows);
}

/** Look up the line id bound to a conversation (null for legacy rows). */
export async function resolveConversationLineId(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const query = (db.from("conversations") as any)
      .select("line_id")
      .eq("id", conversationId)
      .eq("account_id", accountId);
    const row =
      (await trySingle<{ line_id?: string | null }>(query, "maybeSingle")) ??
      (await trySingle<{ line_id?: string | null }>(query, "single"));
    const id = row?.line_id;
    return typeof id === "string" && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}
