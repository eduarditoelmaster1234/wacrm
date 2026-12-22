import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  listWabaPhoneNumbers,
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from "@/lib/whatsapp/meta-api";
import { explainMetaError, metaErrorPayload } from "@/lib/whatsapp/meta-error-explain";
import { phoneNumberBelongsToWaba } from "@/lib/whatsapp/waba-pairing";
import { lineIdSchema, registerLineSchema } from "@/lib/lines/schema";
import {
  lineViewWithStats,
  metaFailureResponse,
  validationErrorResponse,
} from "@/lib/lines/route-helpers";
import { loadOwnedLine } from "@/lib/lines/server";
import { LINE_FULL_COLUMNS, type RawLineRow } from "@/lib/lines/server-utils";

const t = getT("Api");

export async function POST(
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

    const parsedId = lineIdSchema.safeParse((await params).id);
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
    const parsed = registerLineSchema.safeParse(body);
    if (!parsed.success) return validationErrorResponse(parsed.error);

    const line = await loadOwnedLine(
      supabaseAdmin(),
      accountId,
      parsedId.data,
      LINE_FULL_COLUMNS,
    );
    if (!line) {
      return NextResponse.json({ error: t("lines.notFound") }, { status: 404 });
    }
    if (line.is_archived) {
      return NextResponse.json(
        { error: t("lines.archivedCannotRegister") },
        { status: 400 },
      );
    }

    let accessToken: string;
    try {
      accessToken = decrypt(String(line.access_token ?? ""));
    } catch {
      await supabaseAdmin()
        .from("whatsapp_config")
        .update({
          last_registration_error: t("lines.tokenDecryptFailed"),
          updated_at: new Date().toISOString(),
        })
        .eq("id", line.id)
        .eq("account_id", accountId);
      return NextResponse.json(
        { error: t("lines.tokenDecryptFailed"), code: "token_decryption_failed" },
        { status: 400 },
      );
    }

    const metaCtx = {
      phoneNumberId: line.phone_number_id,
      wabaId: line.waba_id ?? null,
    };

    // Pre-flight: prove the token can read this number and (when on file)
    // that the number still lives under the stored WABA before mutating.
    try {
      await verifyPhoneNumber({
        phoneNumberId: line.phone_number_id,
        accessToken,
      });
    } catch (err) {
      const explained = explainMetaError(err, "verify_number", metaCtx);
      await supabaseAdmin()
        .from("whatsapp_config")
        .update({
          last_registration_error: explained.summary,
          updated_at: new Date().toISOString(),
        })
        .eq("id", line.id)
        .eq("account_id", accountId);
      return metaFailureResponse(
        "register",
        err,
        "verify_number",
        metaCtx,
      );
    }

    if (line.waba_id) {
      try {
        const numbers = await listWabaPhoneNumbers({
          wabaId: line.waba_id,
          accessToken,
        });
        if (!phoneNumberBelongsToWaba(numbers, line.phone_number_id)) {
          return NextResponse.json(
            {
              error: t("lines.wabaMismatch"),
              code: "waba_mismatch",
              field: "waba_id",
            },
            { status: 400 },
          );
        }
      } catch (err) {
        return metaFailureResponse(
          "register",
          err,
          "waba_phone_numbers",
          metaCtx,
        );
      }
    }

    let subscribedAt: string | null = line.subscribed_apps_at ?? null;
    if (line.waba_id) {
      try {
        await subscribeWabaToApp({
          wabaId: line.waba_id,
          accessToken,
        });
        subscribedAt = new Date().toISOString();
      } catch (err) {
        const explained = explainMetaError(err, "subscribe_waba", metaCtx);
        if (explained.code !== null) {
          await supabaseAdmin()
            .from("whatsapp_config")
            .update({
              last_registration_error: explained.summary,
              updated_at: new Date().toISOString(),
            })
            .eq("id", line.id)
            .eq("account_id", accountId);
        }
        return metaFailureResponse(
          "register",
          err,
          "subscribe_waba",
          metaCtx,
        );
      }
    }

    try {
      await registerPhoneNumber({
        phoneNumberId: line.phone_number_id,
        accessToken,
        pin: parsed.data.pin,
      });
    } catch (err) {
      const explained = explainMetaError(err, "register", metaCtx);
      await supabaseAdmin()
        .from("whatsapp_config")
        .update({
          last_registration_error: explained.summary,
          updated_at: new Date().toISOString(),
        })
        .eq("id", line.id)
        .eq("account_id", accountId);
      return NextResponse.json(
        {
          error: explained.summary,
          code: "register_failed",
          meta: metaErrorPayload(explained),
        },
        { status: explained.httpStatus },
      );
    }

    const now = new Date().toISOString();
    const patch = {
      registered_at: now,
      subscribed_apps_at: subscribedAt,
      status: "connected",
      last_registration_error: null,
      updated_at: now,
    };
    const { error } = await supabaseAdmin()
      .from("whatsapp_config")
      .update(patch)
      .eq("id", line.id)
      .eq("account_id", accountId);
    if (error) {
      console.error("[lines] register save failed:", error.message);
      return NextResponse.json(
        { error: t("lines.updateFailed") },
        { status: 500 },
      );
    }

    const updated = { ...line, ...patch } as RawLineRow;
    return NextResponse.json({
      success: true,
      line: await lineViewWithStats(supabase, accountId, updated),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
