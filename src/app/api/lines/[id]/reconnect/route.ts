import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { encrypt } from "@/lib/whatsapp/encryption";
import { resolveVerifyTokenForSave } from "@/lib/whatsapp/verify-token";
import {
  listWabaPhoneNumbers,
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from "@/lib/whatsapp/meta-api";
import { explainMetaError, metaErrorPayload } from "@/lib/whatsapp/meta-error-explain";
import { phoneNumberBelongsToWaba } from "@/lib/whatsapp/waba-pairing";
import { lineIdSchema, manualReconnectSchema } from "@/lib/lines/schema";
import {
  lineViewWithStats,
  metaFailureResponse,
  validationErrorResponse,
} from "@/lib/lines/route-helpers";
import { loadOwnedLine } from "@/lib/lines/server";
import {
  LINE_FULL_COLUMNS,
  normalizeQuality,
  type RawLineRow,
} from "@/lib/lines/server-utils";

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
    const parsed = manualReconnectSchema.safeParse(body);
    if (!parsed.success) return validationErrorResponse(parsed.error);
    const input = parsed.data;

    const line = await loadOwnedLine(
      supabaseAdmin(),
      accountId,
      parsedId.data,
      LINE_FULL_COLUMNS,
    );
    if (!line) {
      return NextResponse.json({ error: t("lines.notFound") }, { status: 404 });
    }

    const wabaId = input.waba_id ?? line.waba_id ?? null;
    const metaCtx = {
      phoneNumberId: line.phone_number_id,
      wabaId,
    };

    let phoneInfo;
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId: line.phone_number_id,
        accessToken: input.access_token,
      });
    } catch (err) {
      return metaFailureResponse("reconnect", err, "verify_number", metaCtx);
    }

    if (wabaId) {
      let numbers;
      try {
        numbers = await listWabaPhoneNumbers({
          wabaId,
          accessToken: input.access_token,
        });
      } catch (err) {
        return metaFailureResponse(
          "reconnect",
          err,
          "waba_phone_numbers",
          metaCtx,
        );
      }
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
    }

    let encryptedToken: string;
    let encryptedVerifyToken: string | null;
    try {
      encryptedToken = encrypt(input.access_token);
      encryptedVerifyToken = resolveVerifyTokenForSave(
        input.verify_token,
        line.verify_token ?? null,
      );
    } catch {
      return NextResponse.json(
        { error: t("lines.encryptFailed") },
        { status: 500 },
      );
    }

    let registeredAt: string | null = line.registered_at ?? null;
    let registrationError: string | null = null;
    let registrationMeta: ReturnType<typeof metaErrorPayload> | null = null;
    const registrationSkipped = !input.pin && registeredAt == null;

    if (input.pin) {
      try {
        await registerPhoneNumber({
          phoneNumberId: line.phone_number_id,
          accessToken: input.access_token,
          pin: input.pin,
        });
        registeredAt = new Date().toISOString();
      } catch (err) {
        const explained = explainMetaError(err, "register", metaCtx);
        registrationError = explained.summary;
        registrationMeta = metaErrorPayload(explained);
        console.error(
          "[lines] reconnect /register failed:",
          explained.metaMessage,
          registrationMeta,
        );
      }
    }

    let subscribedAt: string | null = line.subscribed_apps_at ?? null;
    if (wabaId) {
      try {
        await subscribeWabaToApp({
          wabaId,
          accessToken: input.access_token,
        });
        subscribedAt = new Date().toISOString();
      } catch (err) {
        return metaFailureResponse(
          "reconnect",
          err,
          "subscribe_waba",
          metaCtx,
        );
      }
    }

    const now = new Date().toISOString();
    const patch = {
      alias: input.alias,
      waba_id: wabaId,
      access_token: encryptedToken,
      verify_token: encryptedVerifyToken,
      status: registrationError ? "disconnected" : "connected",
      connected_at: registrationError
        ? null
        : line.connected_at ?? now,
      registered_at: registrationError ? null : registeredAt,
      subscribed_apps_at: subscribedAt,
      last_registration_error: registrationError,
      display_phone_number: phoneInfo.display_phone_number ?? null,
      verified_name: phoneInfo.verified_name ?? null,
      quality_rating: normalizeQuality(phoneInfo.quality_rating),
      last_synced_at: now,
      last_sync_error: null,
      updated_at: now,
    };
    const { error } = await supabaseAdmin()
      .from("whatsapp_config")
      .update(patch)
      .eq("id", line.id)
      .eq("account_id", accountId);
    if (error) {
      console.error("[lines] reconnect update failed:", error.message);
      return NextResponse.json(
        { error: t("lines.updateFailed") },
        { status: 500 },
      );
    }

    const updated = { ...line, ...patch } as RawLineRow;
    return NextResponse.json({
      success: !registrationError,
      saved: true,
      registered: registeredAt != null,
      registration_skipped: registrationSkipped && !registrationError,
      registration_error: registrationError,
      meta: registrationMeta,
      line: await lineViewWithStats(supabase, accountId, updated),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
