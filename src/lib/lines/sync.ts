import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  getBusinessPortfolioName,
  getPhoneNumberSyncInfo,
  MetaApiError,
} from "@/lib/whatsapp/meta-api";
import { explainMetaError } from "@/lib/whatsapp/meta-error-explain";
import {
  metaSyncPatch,
  sanitizeErrorMessage,
  type RawLineRow,
} from "./server-utils";

export class LineSyncError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly meta: Record<string, unknown> | null;
  constructor(
    code: string,
    message: string,
    httpStatus = 502,
    meta: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = "LineSyncError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.meta = meta;
  }
}

/**
 * Refresh one line from Meta Graph API and persist the snapshot.
 *
 * Only called from explicit sync actions (never on page render), and
 * always isolated per line so a failure on one number never aborts a
 * bulk refresh. No tokens are logged or returned.
 */
export async function syncLineWithMeta(
  db: SupabaseClient,
  line: RawLineRow,
): Promise<RawLineRow> {
  const now = new Date().toISOString();
  const accountId = String(line.account_id ?? "");
  const lineId = String(line.id);

  const recordFailure = async (message: string) => {
    try {
      await db
        .from("whatsapp_config")
        .update({ last_sync_error: message, updated_at: now })
        .eq("id", lineId)
        .eq("account_id", accountId);
    } catch {
      // best-effort persistence of the diagnostic
    }
  };

  let accessToken: string;
  try {
    if (!line.access_token) throw new Error("missing token");
    accessToken = decrypt(String(line.access_token));
  } catch {
    const message = "token_decryption_failed";
    await recordFailure(message);
    throw new LineSyncError("token_decryption_failed", message, 400);
  }

  let info;
  try {
    info = await getPhoneNumberSyncInfo({
      phoneNumberId: String(line.phone_number_id),
      accessToken,
    });
  } catch (err) {
    const explained = explainMetaError(err, "verify_number", {
      phoneNumberId: String(line.phone_number_id),
      wabaId: line.waba_id ?? null,
    });
    const safe = sanitizeErrorMessage(explained.metaMessage);
    await recordFailure(safe);
    throw new LineSyncError(
      "meta_sync_failed",
      explained.summary,
      explained.httpStatus,
      {
        code: explained.code,
        subcode: explained.subcode,
        fbtrace_id: explained.fbtraceId,
        step: explained.step,
      },
    );
  }

  let businessName: string | null | undefined = undefined;
  if (line.business_portfolio_id) {
    businessName = await getBusinessPortfolioName({
      businessId: String(line.business_portfolio_id),
      accessToken,
    }).catch(() => null);
  }

  const patch = metaSyncPatch(info, now, businessName);
  const { error } = await db
    .from("whatsapp_config")
    .update(patch)
    .eq("id", lineId)
    .eq("account_id", accountId);
  if (error) {
    throw new LineSyncError(
      "save_failed",
      sanitizeErrorMessage(error.message),
      500,
    );
  }

  return { ...line, ...patch } as RawLineRow;
}

export function isMetaAuthError(err: unknown): boolean {
  return err instanceof MetaApiError && (err.code === 190 || err.httpStatus === 401);
}
