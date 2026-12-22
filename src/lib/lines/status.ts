import type { LineDerivedStatus, LineLocalStatus } from "./types";

export interface LineStatusInput {
  /** WACRM connection status (credentials saved / verified). */
  status?: string | null;
  /** Meta phone-number `status` field: CONNECTED, DISCONNECTED, PENDING… */
  metaStatus?: string | null;
  qualityRating?: string | null;
  nameStatus?: string | null;
  codeVerificationStatus?: string | null;
  lastRegistrationError?: string | null;
  lastSyncError?: string | null;
}

const ALERT_META_STATUSES = new Set([
  "FLAGGED",
  "RESTRICTED",
  "RATE_LIMITED",
  "BANNED",
  "DISABLED",
  "MESSAGING_LIMIT_TIER_0",
]);

const OFFLINE_META_STATUSES = new Set(["DISCONNECTED", "OFFLINE", "DELETED"]);

const WARNING_NAME_STATUSES = new Set(["DECLINED", "EXPIRED"]);

/**
 * Derive the operational status shown in the Lines screen.
 *
 * These are WACRM-derived states built on top of Meta's raw values:
 * - disconnected: WACRM has no working connection/credentials saved
 * - pending_review: Meta is reviewing the display name or number
 * - offline: WACRM credentials exist but Meta reports the number offline
 * - warning: connected, but quality/name/subscription signals need attention
 * - operational: connected with no reported alert
 *
 * Meta's raw `status` / `name_status` stay separate on the line view so
 * the UI can always show what came from Meta versus what WACRM derived.
 */
export function deriveLineStatus(input: LineStatusInput): LineDerivedStatus {
  if ((input.status ?? "disconnected") !== "connected") {
    return "disconnected";
  }

  const metaStatus = (input.metaStatus ?? "").trim().toUpperCase();
  const nameStatus = (input.nameStatus ?? "").trim().toUpperCase();
  const quality = (input.qualityRating ?? "").trim().toUpperCase();

  if (nameStatus === "PENDING_REVIEW" || metaStatus === "PENDING") {
    return "pending_review";
  }

  if (OFFLINE_META_STATUSES.has(metaStatus)) {
    return "offline";
  }

  if (ALERT_META_STATUSES.has(metaStatus)) {
    return "warning";
  }

  if (WARNING_NAME_STATUSES.has(nameStatus)) {
    return "warning";
  }

  if (quality === "RED" || quality === "YELLOW") {
    return "warning";
  }

  if (input.lastRegistrationError || input.lastSyncError) {
    return "warning";
  }

  return "operational";
}

export function isLineConnected(status?: string | null): boolean {
  return status === "connected";
}

export function toLocalLineStatus(status?: string | null): LineLocalStatus {
  return status === "connected" ? "connected" : "disconnected";
}

export function lineDisplayName(input: {
  alias?: string | null;
  verifiedName?: string | null;
  displayPhoneNumber?: string | null;
  phoneNumberId: string;
}): string {
  const alias = input.alias?.trim();
  if (alias) return alias;
  const verified = input.verifiedName?.trim();
  if (verified) return verified;
  const phone = input.displayPhoneNumber?.trim();
  if (phone) return phone;
  return input.phoneNumberId;
}

/** Format a stored display phone for a compact, readable line row. */
export function formatLinePhone(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Meta already returns formatted numbers (e.g. "+1 555-010-1234").
  if (!/^\+?\d+$/.test(trimmed)) return trimmed;
  const digits = trimmed.replace(/^\+/, "");
  if (digits.length <= 4) return `+${digits}`;
  return `+${digits.replace(/(\d{1,3})(\d{2,4})(\d{2,4})(\d+)?/, (_, a, b, c, d) =>
    [a, b, c, d].filter(Boolean).join(" "),
  )}`;
}

export const LINE_STATUS_SORT_ORDER: Record<LineDerivedStatus, number> = {
  warning: 0,
  offline: 1,
  disconnected: 2,
  pending_review: 3,
  operational: 4,
};
