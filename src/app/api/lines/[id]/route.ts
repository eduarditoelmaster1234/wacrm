import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { lineAliasPatchSchema, lineIdSchema } from "@/lib/lines/schema";
import {
  lineViewWithStats,
  validationErrorResponse,
} from "@/lib/lines/route-helpers";
import { loadOwnedLine } from "@/lib/lines/server";
import { LINE_CLIENT_COLUMNS, type RawLineRow } from "@/lib/lines/server-utils";

const t = getT("Api");

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, accountId } = await requireRole("viewer");
    const rawId = (await params).id;
    const parsedId = lineIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { error: t("lines.invalidLineId") },
        { status: 400 },
      );
    }
    const row = await loadOwnedLine(
      supabase,
      accountId,
      parsedId.data,
      LINE_CLIENT_COLUMNS,
    );
    if (!row) {
      return NextResponse.json({ error: t("lines.notFound") }, { status: 404 });
    }
    return NextResponse.json({
      line: await lineViewWithStats(supabase, accountId, row),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, accountId, userId } = await requireRole("admin");
    const limit = checkRateLimit(
      `lines-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const rawId = (await params).id;
    const parsedId = lineIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { error: t("lines.invalidLineId") },
        { status: 400 },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: t("lines.invalidJson") },
        { status: 400 },
      );
    }
    const parsed = lineAliasPatchSchema.safeParse(body);
    if (!parsed.success) return validationErrorResponse(parsed.error);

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
      .update({ alias: parsed.data.alias, updated_at: now })
      .eq("id", parsedId.data)
      .eq("account_id", accountId);
    if (error) {
      console.error("[lines] alias update failed:", error.message);
      return NextResponse.json(
        { error: t("lines.updateFailed") },
        { status: 500 },
      );
    }

    const updated = { ...existing, alias: parsed.data.alias, updated_at: now };
    return NextResponse.json({
      success: true,
      line: await lineViewWithStats(supabase, accountId, updated as RawLineRow),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
