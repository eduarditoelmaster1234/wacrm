import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { isUniqueViolation } from "@/lib/contacts/dedupe";
import { encrypt } from "@/lib/whatsapp/encryption";
import {
  exchangeEmbeddedSignupCode,
  getBusinessPortfolioName,
  getPhoneNumberSyncInfo,
  listWabaPhoneNumbers,
  registerPhoneNumber,
  subscribeWabaToApp,
} from "@/lib/whatsapp/meta-api";
import { explainMetaError, metaErrorPayload } from "@/lib/whatsapp/meta-error-explain";
import { phoneNumberBelongsToWaba } from "@/lib/whatsapp/waba-pairing";
import {
  getEmbeddedConfig,
  resolveEmbeddedAppSecret,
} from "@/lib/lines/embedded-config";
import { embeddedExchangeSchema } from "@/lib/lines/schema";
import {
  lineViewWithStats,
  metaFailureResponse,
  validationErrorResponse,
} from "@/lib/lines/route-helpers";
import { fetchAccountLines, loadOwnedLine } from "@/lib/lines/server";
import {
  LINE_CLIENT_COLUMNS,
  LINE_FULL_COLUMNS,
  metaSyncPatch,
  type RawLineRow,
} from "@/lib/lines/server-utils";

const t = getT("Api");

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole("admin");
    const limit = checkRateLimit(
      `lines-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin,
    );
    if (!limit.success) return rateLimitResponse(limit);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: t("lines.invalidJson") },
        { status: 400 },
      );
    }
    const parsed = embeddedExchangeSchema.safeParse(body);
    if (!parsed.success) return validationErrorResponse(parsed.error);
    const input = parsed.data;

    const embedded = getEmbeddedConfig();
    const appSecret = resolveEmbeddedAppSecret();
    if (!embedded.enabled || !embedded.appId || !appSecret) {
      return NextResponse.json(
        {
          error: t("lines.embeddedNotConfigured"),
          code: "embedded_not_configured",
          missing: embedded.missing,
        },
        { status: 503 },
      );
    }

    // Server-side exchange. The authorization code and token never reach
    // the browser or logs.
    let accessToken: string;
    try {
      const exchanged = await exchangeEmbeddedSignupCode({
        appId: embedded.appId,
        appSecret,
        code: input.code,
      });
      accessToken = exchanged.accessToken;
    } catch (err) {
      return metaFailureResponse("embedded-exchange", err, "oauth_exchange", {});
    }

    const metaCtx = {
      phoneNumberId: input.phone_number_id,
      wabaId: input.waba_id,
    };

    let info;
    try {
      info = await getPhoneNumberSyncInfo({
        phoneNumberId: input.phone_number_id,
        accessToken,
      });
    } catch (err) {
      return metaFailureResponse(
        "embedded-exchange",
        err,
        "verify_number",
        metaCtx,
      );
    }

    try {
      const numbers = await listWabaPhoneNumbers({
        wabaId: input.waba_id,
        accessToken,
      });
      if (!phoneNumberBelongsToWaba(numbers, input.phone_number_id)) {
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
        "embedded-exchange",
        err,
        "waba_phone_numbers",
        metaCtx,
      );
    }

    let existingLine: RawLineRow | null = null;
    if (input.line_id) {
      existingLine = await loadOwnedLine(
        supabaseAdmin(),
        accountId,
        input.line_id,
        LINE_FULL_COLUMNS,
      );
      if (!existingLine) {
        return NextResponse.json(
          { error: t("lines.notFound") },
          { status: 404 },
        );
      }
      if (existingLine.phone_number_id !== input.phone_number_id) {
        return NextResponse.json(
          { error: t("lines.linePhoneMismatch"), code: "line_phone_mismatch" },
          { status: 409 },
        );
      }
    } else {
      const { data: claimed, error: claimedErr } = await supabaseAdmin()
        .from("whatsapp_config")
        .select("id, account_id")
        .eq("phone_number_id", input.phone_number_id)
        .maybeSingle();
      if (claimedErr) {
        console.error("[lines] embedded duplicate check failed:", claimedErr.message);
        return NextResponse.json(
          { error: t("lines.loadFailed") },
          { status: 500 },
        );
      }
      if (claimed) {
        return NextResponse.json(
          {
            error:
              claimed.account_id === accountId
                ? t("lines.numberAlreadyInAccount")
                : t("lines.numberLinkedElsewhere"),
            code: "phone_number_id_exists",
          },
          { status: 409 },
        );
      }
    }

    // Verify WABA subscription first (idempotent).
    const now = new Date().toISOString();
    let subscribedAt: string | null = existingLine?.subscribed_apps_at ?? null;
    try {
      await subscribeWabaToApp({
        wabaId: input.waba_id,
        accessToken,
      });
      subscribedAt = now;
    } catch (err) {
      return metaFailureResponse(
        "embedded-exchange",
        err,
        "subscribe_waba",
        metaCtx,
      );
    }

    let registeredAt: string | null = existingLine?.registered_at ?? null;
    let registrationError: string | null = null;
    let registrationMeta: ReturnType<typeof metaErrorPayload> | null = null;
    const registrationSkipped = !input.pin && registeredAt == null;

    if (input.pin) {
      try {
        await registerPhoneNumber({
          phoneNumberId: input.phone_number_id,
          accessToken,
          pin: input.pin,
        });
        registeredAt = now;
      } catch (err) {
        const explained = explainMetaError(err, "register", metaCtx);
        registrationError = explained.summary;
        registrationMeta = metaErrorPayload(explained);
        console.error(
          "[lines] embedded /register failed:",
          explained.metaMessage,
          registrationMeta,
        );
      }
    }

    let encryptedToken: string;
    let explicitEncryptedVerifyToken: string | null = null;
    try {
      encryptedToken = encrypt(accessToken);
      if (input.verify_token) {
        explicitEncryptedVerifyToken = encrypt(input.verify_token);
      }
    } catch {
      return NextResponse.json(
        { error: t("lines.encryptFailed") },
        { status: 500 },
      );
    }

    let verifyToken = explicitEncryptedVerifyToken ?? existingLine?.verify_token ?? null;
    if (!verifyToken) {
      // Reuse an account-wide verify token when one already exists so all
      // lines share the same handshake value accepted by the webhook.
      const accountLines = await fetchAccountLines<RawLineRow>(
        supabaseAdmin(),
        accountId,
        "verify_token",
      );
      verifyToken =
        accountLines.find((line) => typeof line.verify_token === "string" && line.verify_token)
          ?.verify_token ?? null;
    }

    let businessName: string | null | undefined = undefined;
    if (input.business_id) {
      businessName = await getBusinessPortfolioName({
        businessId: input.business_id,
        accessToken,
      }).catch(() => null);
    }

    const syncFields = metaSyncPatch(info, now, businessName);
    const baseRow = {
      account_id: accountId,
      user_id: userId,
      alias: input.alias ?? existingLine?.alias ?? null,
      phone_number_id: input.phone_number_id,
      waba_id: input.waba_id,
      connection_origin: "embedded_signup",
      business_portfolio_id: input.business_id,
      access_token: encryptedToken,
      verify_token: verifyToken,
      status: registrationError ? "disconnected" : "connected",
      connected_at: registrationError
        ? null
        : existingLine?.connected_at ?? now,
      registered_at: registrationError ? null : registeredAt,
      subscribed_apps_at: subscribedAt,
      last_registration_error: registrationError,
      ...syncFields,
      updated_at: now,
    };

    let saved: RawLineRow;
    if (existingLine) {
      const { error } = await supabaseAdmin()
        .from("whatsapp_config")
        .update(baseRow)
        .eq("id", existingLine.id)
        .eq("account_id", accountId);
      if (error) {
        console.error("[lines] embedded reconnect update failed:", error.message);
        return NextResponse.json(
          { error: t("lines.updateFailed") },
          { status: 500 },
        );
      }
      saved = { ...existingLine, ...baseRow } as RawLineRow;
    } else {
      const { data: inserted, error: insertErr } = await supabaseAdmin()
        .from("whatsapp_config")
        .insert(baseRow)
        .select(LINE_CLIENT_COLUMNS)
        .single();
      if (insertErr || !inserted) {
        if (isUniqueViolation(insertErr)) {
          return NextResponse.json(
            {
              error: t("lines.numberAlreadyInAccount"),
              code: "phone_number_id_exists",
            },
            { status: 409 },
          );
        }
        console.error(
          "[lines] embedded insert failed:",
          insertErr?.message ?? insertErr,
        );
        return NextResponse.json(
          { error: t("lines.saveFailed") },
          { status: 500 },
        );
      }
      saved = inserted as unknown as RawLineRow;
    }

    return NextResponse.json({
      success: !registrationError,
      saved: true,
      registered: registeredAt != null,
      registration_skipped: registrationSkipped && !registrationError,
      registration_error: registrationError,
      meta: registrationMeta,
      line: await lineViewWithStats(supabase, accountId, saved),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
