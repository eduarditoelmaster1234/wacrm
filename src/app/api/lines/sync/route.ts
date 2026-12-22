import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { mapWithConcurrency } from "@/lib/lines/server";
import {
  LINE_FULL_COLUMNS,
  toLineView,
  type RawLineRow,
} from "@/lib/lines/server-utils";
import { LineSyncError, syncLineWithMeta } from "@/lib/lines/sync";
import type { LineSyncResult } from "@/lib/lines/types";

const t = getT("Api");

export async function POST() {
  try {
    const { accountId, userId } = await requireRole("admin");
    const limit = checkRateLimit(
      `lines-sync:${userId}`,
      RATE_LIMITS.linesSync,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { data, error } = await supabaseAdmin()
      .from("whatsapp_config")
      .select(LINE_FULL_COLUMNS)
      .eq("account_id", accountId)
      .eq("is_archived", false);
    if (error) {
      console.error("[lines] bulk sync load failed:", error.message);
      return NextResponse.json(
        { error: t("lines.loadFailed") },
        { status: 500 },
      );
    }
    const rows = (Array.isArray(data) ? data : data ? [data] : []) as unknown as RawLineRow[];

    const results = await mapWithConcurrency(rows, 5, async (line) => {
      try {
        const updated = await syncLineWithMeta(supabaseAdmin(), line);
        const view = toLineView(updated);
        const result: LineSyncResult = {
          lineId: line.id,
          ok: true,
          status: view.status,
        };
        return result;
      } catch (err) {
        const result: LineSyncResult = {
          lineId: line.id,
          ok: false,
          status: null,
          error:
            err instanceof LineSyncError
              ? err.code
              : err instanceof Error
                ? err.message
                : "unknown_error",
        };
        return result;
      }
    });

    const succeeded = results.filter((r) => r.ok).length;
    const failed = results.length - succeeded;
    return NextResponse.json({
      success: failed === 0,
      results,
      succeeded,
      failed,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
