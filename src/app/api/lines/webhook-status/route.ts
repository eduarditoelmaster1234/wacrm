import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { decrypt } from "@/lib/whatsapp/encryption";
import { getSubscribedApps } from "@/lib/whatsapp/meta-api";
import { appSubscriptionState } from "@/lib/whatsapp/waba-pairing";
import { getMetaAppSecrets } from "@/lib/lines/embedded-config";
import { fetchAccountLines, mapWithConcurrency } from "@/lib/lines/server";
import {
  LINE_FULL_COLUMNS,
  sanitizeErrorMessage,
  type RawLineRow,
} from "@/lib/lines/server-utils";
import type {
  WebhookCheck,
  WebhookDiagnosticsResponse,
  WebhookLineSubscription,
} from "@/lib/lines/types";

const PROBE_CHALLENGE = "wacrm_webhook_probe";
const PROBE_TIMEOUT_MS = 8_000;

function publicBaseUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  try {
    return new URL(request.url).origin.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function lineLabel(line: RawLineRow): string {
  return (
    line.alias?.trim() ||
    line.verified_name?.trim() ||
    line.display_phone_number?.trim() ||
    line.phone_number_id
  );
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole("admin");
    const lines = await fetchAccountLines<RawLineRow>(
      supabase,
      accountId,
      LINE_FULL_COLUMNS,
    );
    const activeLines = lines.filter((line) => !line.is_archived);
    const scopeLines = activeLines.length > 0 ? activeLines : lines;

    const webhookUrl = `${publicBaseUrl(request)}/api/whatsapp/webhook`;

    // 1. Signature secret configured server-side (we can't verify Meta's
    //    delivery without actually receiving one).
    const secrets = getMetaAppSecrets();
    const signatureValidation: WebhookCheck = {
      status: secrets.length > 0 ? "ok" : "error",
      detail: secrets.length > 0 ? null : "missing_meta_app_secret",
      meta: { configuredSecrets: secrets.length },
    };

    // 2. Handshake probe against our own public webhook URL using a real
    //    verify token from the account. This verifies endpoint reachability
    //    and the GET validation logic; it does NOT prove Meta is delivering.
    let verifyToken: string | null = null;
    for (const line of scopeLines) {
      if (!line.verify_token) continue;
      try {
        verifyToken = decrypt(String(line.verify_token));
        break;
      } catch {
        // try next row
      }
    }

    let endpointAccessibility: WebhookCheck;
    let verifyHandshake: WebhookCheck;
    if (!verifyToken) {
      endpointAccessibility = {
        status: "unverifiable",
        detail: "missing_verify_token",
      };
      verifyHandshake = {
        status: "error",
        detail: "missing_verify_token",
      };
    } else if (!webhookUrl.startsWith("http")) {
      endpointAccessibility = { status: "unverifiable", detail: "missing_public_url" };
      verifyHandshake = { status: "unverifiable", detail: "missing_public_url" };
    } else {
      try {
        const params = new URLSearchParams({
          "hub.mode": "subscribe",
          "hub.challenge": PROBE_CHALLENGE,
          "hub.verify_token": verifyToken,
        });
        const response = await fetch(`${webhookUrl}?${params.toString()}`, {
          method: "GET",
          cache: "no-store",
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        const body = await response.text().catch(() => "");
        if (response.ok && body === PROBE_CHALLENGE) {
          endpointAccessibility = { status: "ok" };
          verifyHandshake = { status: "ok" };
        } else if (response.ok) {
          endpointAccessibility = { status: "ok" };
          verifyHandshake = {
            status: "error",
            detail: "handshake_challenge_mismatch",
            meta: { httpStatus: response.status },
          };
        } else {
          endpointAccessibility = {
            status: response.status >= 500 ? "error" : "ok",
            detail: response.status >= 500 ? "endpoint_error" : null,
            meta: { httpStatus: response.status },
          };
          verifyHandshake = {
            status: "error",
            detail: "handshake_rejected",
            meta: { httpStatus: response.status },
          };
        }
      } catch (err) {
        endpointAccessibility = {
          status: "error",
          detail: "endpoint_unreachable",
          meta: { message: sanitizeErrorMessage(err) },
        };
        verifyHandshake = {
          status: "unverifiable",
          detail: "endpoint_unreachable",
        };
      }
    }

    // 3. WABA subscription check, grouped by WABA to avoid one Meta call
    //    per line when several numbers share a WABA.
    const wabaMap = new Map<string, RawLineRow>();
    for (const line of scopeLines) {
      if (line.waba_id && !wabaMap.has(line.waba_id)) {
        wabaMap.set(line.waba_id, line);
      }
    }
    const wabaEntries = [...wabaMap.entries()];
    const lineSubscriptions: WebhookLineSubscription[] = await mapWithConcurrency(
      wabaEntries,
      4,
      async ([wabaId, line]) => {
        const base: WebhookLineSubscription = {
          lineId: line.id,
          wabaId,
          lineName: lineLabel(line),
          status: "error",
          subscribed: null,
          appIdMatch: null,
          error: null,
        };
        let accessToken: string;
        try {
          accessToken = decrypt(String(line.access_token ?? ""));
        } catch {
          return {
            ...base,
            status: "error",
            error: "token_decryption_failed",
          };
        }
        try {
          const subs = await getSubscribedApps({ wabaId, accessToken });
          const state = appSubscriptionState(subs, process.env.META_APP_ID);
          if (!state.subscribed) {
            return {
              ...base,
              status: "error",
              subscribed: false,
              appIdMatch: state.appIdMatch,
              error: "subscription_pending",
            };
          }
          if (state.appIdMatch === false) {
            return {
              ...base,
              status: "warning",
              subscribed: true,
              appIdMatch: false,
              error: "app_id_mismatch",
            };
          }
          return {
            ...base,
            status: "ok",
            subscribed: true,
            appIdMatch: state.appIdMatch,
          };
        } catch (err) {
          return {
            ...base,
            status: "warning",
            error: sanitizeErrorMessage(err),
          };
        }
      },
    );

    const checkedWabas = lineSubscriptions.filter((s) => s.subscribed !== null).length;
    const subscribedWabas = lineSubscriptions.filter((s) => s.subscribed === true).length;
    const anySubError = lineSubscriptions.some((s) => s.status === "error");
    const anyWarning = lineSubscriptions.some((s) => s.status === "warning");
    const wabaSubscriptions: WebhookDiagnosticsResponse["checks"]["wabaSubscriptions"] = {
      status:
        wabaEntries.length === 0
          ? "unverifiable"
          : anySubError
            ? "error"
            : anyWarning
              ? "warning"
              : "ok",
      detail:
        wabaEntries.length === 0
          ? "no_waba_ids"
          : anySubError
            ? lineSubscriptions.find((s) => s.status === "error")?.error ?? "subscription_error"
            : anyWarning
              ? lineSubscriptions.find((s) => s.status === "warning")?.error ?? "subscription_warning"
              : null,
      subscribedWabas,
      checkedWabas,
      lines: lineSubscriptions,
      meta: {
        totalWabas: wabaEntries.length,
        subscribedWabas,
      },
    };

    const metaDelivery: WebhookCheck = {
      status: "unverifiable",
      detail: "meta_delivery_cannot_be_verified",
    };

    const explicitFailure =
      signatureValidation.status === "error" ||
      endpointAccessibility.status === "error" ||
      verifyHandshake.status === "error" ||
      wabaSubscriptions.status === "error";
    const fullyVerified =
      signatureValidation.status === "ok" &&
      endpointAccessibility.status === "ok" &&
      verifyHandshake.status === "ok" &&
      wabaSubscriptions.status === "ok";

    const overall: WebhookDiagnosticsResponse["overall"] = explicitFailure
      ? "attention"
      : fullyVerified
        ? "configured"
        : "unverifiable";

    const body: WebhookDiagnosticsResponse = {
      webhookUrl,
      overall,
      checks: {
        signatureValidation,
        endpointAccessibility,
        verifyHandshake,
        wabaSubscriptions,
        metaDelivery,
      },
    };
    return NextResponse.json(body);
  } catch (err) {
    return toErrorResponse(err);
  }
}
