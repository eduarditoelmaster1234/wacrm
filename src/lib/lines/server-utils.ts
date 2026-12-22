import { deriveLineStatus, lineDisplayName, toLocalLineStatus } from "./status";
import type {
  LineConnectionOrigin,
  LineDerivedStatus,
  LineView,
  LinesSummary,
} from "./types";

/** Columns safe to fetch and serialize (token columns are read-only server
 * checks and never included in API payloads). */
export const LINE_CLIENT_COLUMNS =
  "id, account_id, user_id, phone_number_id, waba_id, alias, is_archived, archived_at, connection_origin, business_portfolio_id, business_portfolio_name, display_phone_number, verified_name, quality_rating, messaging_limit, meta_status, meta_name_status, meta_code_verification_status, last_synced_at, last_sync_error, status, registered_at, subscribed_apps_at, last_registration_error, connected_at, created_at, updated_at, verify_token";

export const LINE_FULL_COLUMNS = `${LINE_CLIENT_COLUMNS}, access_token, app_secret_binding, mirror_inbound_media`;

export interface RawLineRow {
  id: string;
  account_id?: string;
  user_id?: string;
  phone_number_id: string;
  waba_id?: string | null;
  alias?: string | null;
  is_archived?: boolean | null;
  archived_at?: string | null;
  connection_origin?: string | null;
  business_portfolio_id?: string | null;
  business_portfolio_name?: string | null;
  display_phone_number?: string | null;
  verified_name?: string | null;
  quality_rating?: string | null;
  messaging_limit?: string | null;
  meta_status?: string | null;
  meta_name_status?: string | null;
  meta_code_verification_status?: string | null;
  last_synced_at?: string | null;
  last_sync_error?: string | null;
  status?: string | null;
  registered_at?: string | null;
  subscribed_apps_at?: string | null;
  last_registration_error?: string | null;
  connected_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  verify_token?: string | null;
  access_token?: string | null;
  [key: string]: unknown;
}

export interface ActivityStat {
  conversation_count?: number | string | null;
  last_message_at?: string | null;
}

function normalizeOrigin(value: unknown): LineConnectionOrigin {
  return value === "embedded_signup" ? "embedded_signup" : "manual";
}

export function toLineView(
  row: RawLineRow,
  stat?: ActivityStat | null,
): LineView {
  const localStatus = toLocalLineStatus(row.status);
  const status: LineDerivedStatus = deriveLineStatus({
    status: row.status,
    metaStatus: row.meta_status,
    qualityRating: row.quality_rating,
    nameStatus: row.meta_name_status,
    codeVerificationStatus: row.meta_code_verification_status,
    lastRegistrationError: row.last_registration_error,
    lastSyncError: row.last_sync_error,
  });
  const count = Number(stat?.conversation_count ?? 0);
  return {
    id: row.id,
    alias: row.alias ?? null,
    displayName: lineDisplayName({
      alias: row.alias,
      verifiedName: row.verified_name,
      displayPhoneNumber: row.display_phone_number,
      phoneNumberId: row.phone_number_id,
    }),
    phoneNumberId: row.phone_number_id,
    wabaId: row.waba_id ?? null,
    businessPortfolioId: row.business_portfolio_id ?? null,
    businessPortfolioName: row.business_portfolio_name ?? null,
    displayPhoneNumber: row.display_phone_number ?? null,
    verifiedName: row.verified_name ?? null,
    origin: normalizeOrigin(row.connection_origin),
    status,
    localStatus,
    metaStatus: row.meta_status ?? null,
    qualityRating: row.quality_rating ?? null,
    messagingLimit: row.messaging_limit ?? null,
    nameStatus: row.meta_name_status ?? null,
    codeVerificationStatus: row.meta_code_verification_status ?? null,
    registered: Boolean(row.registered_at),
    registeredAt: row.registered_at ?? null,
    subscribedAppsAt: row.subscribed_apps_at ?? null,
    lastRegistrationError: row.last_registration_error ?? null,
    lastSyncedAt: row.last_synced_at ?? null,
    lastSyncError: row.last_sync_error ?? null,
    isArchived: Boolean(row.is_archived),
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at ?? new Date(0).toISOString(),
    updatedAt: row.updated_at ?? null,
    conversationCount: Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0,
    lastMessageAt: stat?.last_message_at ?? null,
    hasVerifyToken: Boolean(row.verify_token),
  };
}

export function summarizeLines(
  rows: readonly RawLineRow[],
  stats: ReadonlyMap<string, ActivityStat> = new Map(),
): LinesSummary {
  let archived = 0;
  let connected = 0;
  let operational = 0;
  let withProblems = 0;
  let pendingReview = 0;
  for (const row of rows) {
    if (row.is_archived) {
      archived += 1;
      continue;
    }
    const view = toLineView(row, stats.get(row.id));
    if (view.localStatus === "connected") connected += 1;
    if (view.status === "operational") operational += 1;
    else if (view.status === "pending_review") pendingReview += 1;
    else withProblems += 1;
  }
  return {
    total: rows.filter((row) => !row.is_archived).length,
    connected,
    operational,
    withProblems,
    pendingReview,
    archived,
  };
}

/** Normalize Meta's quality enum to a compact stored value. */
export function normalizeQuality(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toUpperCase();
  if (value === "GREEN" || value === "YELLOW" || value === "RED" || value === "NA") {
    return value;
  }
  return null;
}

export function normalizeMetaStatus(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toUpperCase();
  return value ? value.slice(0, 64) : null;
}

/** Strip anything token-like from error text persisted or returned to UI. */
export function sanitizeErrorMessage(input: unknown): string {
  const raw =
    input instanceof Error
      ? input.message
      : typeof input === "string"
        ? input
        : "Unknown error";
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/EAA[A-Za-z0-9_-]{10,}/g, "[redacted]")
    .slice(0, 300);
}

export function metaSyncPatch(
  info: {
    display_phone_number?: unknown;
    verified_name?: unknown;
    quality_rating?: unknown;
    status?: unknown;
    name_status?: unknown;
    code_verification_status?: unknown;
    whatsapp_business_manager_messaging_limit?: unknown;
  },
  now: string,
  businessPortfolioName?: string | null,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    display_phone_number:
      typeof info.display_phone_number === "string"
        ? info.display_phone_number
        : null,
    verified_name:
      typeof info.verified_name === "string" ? info.verified_name : null,
    quality_rating: normalizeQuality(info.quality_rating),
    messaging_limit:
      typeof info.whatsapp_business_manager_messaging_limit === "string"
        ? info.whatsapp_business_manager_messaging_limit
        : null,
    meta_status: normalizeMetaStatus(info.status),
    meta_name_status: normalizeMetaStatus(info.name_status),
    meta_code_verification_status: normalizeMetaStatus(
      info.code_verification_status,
    ),
    last_synced_at: now,
    last_sync_error: null,
    updated_at: now,
  };
  if (businessPortfolioName !== undefined) {
    patch.business_portfolio_name = businessPortfolioName;
  }
  return patch;
}
