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
import { lineViewWithStats } from "@/lib/lines/route-helpers";
import { loadOwnedLine } from "@/lib/lines/server";
import { LINE_FULL_COLUMNS, type RawLineRow } from "@/lib/lines/server-utils";
import { LineSyncError, syncLineWithMeta } from "@/lib/lines/sync";

const t = getT("Api");

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, accountId, userId } = await requireRole("admin");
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

    const line = await loadOwnedLine(
      supabaseAdmin(),
      accountId,
      parsedId.data,
      LINE_FULL_COLUMNS,
    );
    if (!line) {
      return NextResponse.json({ error: t("lines.notFound") }, { status: 404 });
    }

    try {
      const updated = await syncLineWithMeta(supabaseAdmin(), line);
      return NextResponse.json({
        success: true,
        line: await lineViewWithStats(supabase, accountId, updated),
      });
    } catch (err) {
      if (err instanceof LineSyncError) {
        return NextResponse.json(
          { error: err.message, code: err.code, meta: err.meta },
          { status: err.httpStatus },
        );
      }
      throw err;
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

export type { RawLineRow };
