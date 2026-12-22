import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { lineIdSchema } from "@/lib/lines/schema";
import { loadOwnedLine } from "@/lib/lines/server";
import { LINE_CLIENT_COLUMNS } from "@/lib/lines/server-utils";

const t = getT("Api");

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { accountId, userId } = await requireRole("admin");
    const limit = checkRateLimit(
      `lines-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const parsedId = lineIdSchema.safeParse((await params).id);
    if (!parsedId.success) {
      return NextResponse.json(
        { error: t("lines.invalidLineId") },
        { status: 400 },
      );
    }
    const existing = await loadOwnedLine(
      supabaseAdmin(),
      accountId,
      parsedId.data,
      LINE_CLIENT_COLUMNS,
    );
    if (!existing) {
      return NextResponse.json({ error: t("lines.notFound") }, { status: 404 });
    }

    const now = new Date().toISOString();
    const { error } = await supabaseAdmin()
      .from("whatsapp_config")
      .update({ is_archived: false, archived_at: null, updated_at: now })
      .eq("id", parsedId.data)
      .eq("account_id", accountId);
    if (error) {
      console.error("[lines] restore failed:", error.message);
      return NextResponse.json(
        { error: t("lines.updateFailed") },
        { status: 500 },
      );
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
