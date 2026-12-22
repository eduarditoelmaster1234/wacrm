"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  HelpCircle,
  Loader2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { GatedButton } from "@/components/ui/gated-button";
import type {
  WebhookCheck,
  WebhookCheckStatus,
  WebhookDiagnosticsResponse,
} from "@/lib/lines/types";

const CHECK_ICON: Record<WebhookCheckStatus, typeof CheckCircle2> = {
  ok: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
  unverifiable: HelpCircle,
};

const CHECK_BADGE: Record<
  WebhookCheckStatus,
  "success" | "warning" | "destructive" | "secondary"
> = {
  ok: "success",
  warning: "warning",
  error: "destructive",
  unverifiable: "secondary",
};

const DETAIL_KEYS: Record<string, string> = {
  missing_meta_app_secret: "detailMissingSecret",
  missing_verify_token: "detailMissingVerifyToken",
  missing_public_url: "detailMissingPublicUrl",
  endpoint_unreachable: "detailEndpointUnreachable",
  endpoint_error: "detailEndpointError",
  handshake_rejected: "detailHandshakeRejected",
  handshake_challenge_mismatch: "detailHandshakeMismatch",
  no_waba_ids: "detailNoWabaIds",
  subscription_pending: "detailSubscriptionPending",
  app_id_mismatch: "detailAppIdMismatch",
  token_decryption_failed: "detailTokenDecryptionFailed",
  meta_delivery_cannot_be_verified: "detailMetaDeliveryUnverifiable",
};

export function WebhookCheckPanel({ canManage }: { canManage: boolean }) {
  const t = useTranslations("Lines.info");
  const tActions = useTranslations("Lines.actions");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<WebhookDiagnosticsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const detailLabel = (detail?: string | null): string | null => {
    if (!detail) return null;
    const key = DETAIL_KEYS[detail];
    return key ? t(key) : detail;
  };

  async function handleCheck() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/lines/webhook-status", {
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || t("checkFailed"));
        setResult(null);
        return;
      }
      setResult(data as WebhookDiagnosticsResponse);
    } catch {
      setError(t("checkFailed"));
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  async function copyUrl() {
    if (!result?.webhookUrl) return;
    try {
      await navigator.clipboard.writeText(result.webhookUrl);
      toast.success(t("copiedUrl"));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  const renderCheck = (
    label: string,
    check: WebhookCheck,
    extra?: React.ReactNode,
  ) => {
    const Icon = CHECK_ICON[check.status];
    return (
      <div className="flex flex-col gap-1 rounded-lg border border-border/70 bg-card-2/25 px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Icon
              aria-hidden
              className={
                check.status === "ok"
                  ? "size-4 text-status-good"
                  : check.status === "warning"
                    ? "size-4 text-status-warning"
                    : check.status === "error"
                      ? "size-4 text-status-critical"
                      : "size-4 text-muted-foreground"
              }
            />
            {label}
          </span>
          <Badge variant={CHECK_BADGE[check.status]}>
            {t(`checkStatus.${check.status}`)}
          </Badge>
        </div>
        {detailLabel(check.detail) && (
          <p className="pl-6 text-xs leading-relaxed text-muted-foreground">
            {detailLabel(check.detail)}
          </p>
        )}
        {extra}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t("webhookDescription")}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <GatedButton
          canAct={canManage}
          gateReason={tActions("gateReason")}
          type="button"
          variant="outline"
          size="sm"
          onClick={handleCheck}
          disabled={loading}
        >
          {loading ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <CheckCircle2 aria-hidden />
          )}
          {loading ? t("checkingWebhook") : t("checkWebhook")}
        </GatedButton>
        {result?.webhookUrl && (
          <span className="flex min-w-0 items-center gap-1.5 rounded-lg border border-border/70 bg-card-2/40 px-2.5 py-1.5">
            <code className="max-w-full truncate font-mono text-xs text-muted-foreground">
              {result.webhookUrl}
            </code>
            <button
              type="button"
              onClick={copyUrl}
              aria-label={t("copyWebhookUrl")}
              className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Copy className="size-3.5" aria-hidden />
            </button>
          </span>
        )}
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>{t("checkFailedTitle")}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {result && (
        <div className="flex flex-col gap-2">
          <Alert
            className={
              result.overall === "configured"
                ? "border-status-good/40 bg-status-good/10"
                : result.overall === "attention"
                  ? "border-status-warning/40 bg-status-warning/10"
                  : "border-border bg-card-2/30"
            }
          >
            <AlertTitle className="text-foreground">
              {t(`overall.${result.overall}`)}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed text-muted-foreground">
              {t("metaDeliveryNote")}
            </AlertDescription>
          </Alert>

          <div className="grid gap-2">
            {renderCheck(
              t("signatureValidation"),
              result.checks.signatureValidation,
            )}
            {renderCheck(
              t("endpointAccessibility"),
              result.checks.endpointAccessibility,
            )}
            {renderCheck(t("verifyHandshake"), result.checks.verifyHandshake)}
            {renderCheck(
              t("wabaSubscriptions"),
              result.checks.wabaSubscriptions,
              result.checks.wabaSubscriptions.checkedWabas > 0 ||
                result.checks.wabaSubscriptions.lines.length > 0 ? (
                <div className="flex flex-col gap-1 pl-6 text-xs text-muted-foreground">
                  <span>
                    {t("wabaCounts", {
                      subscribed: result.checks.wabaSubscriptions.subscribedWabas,
                      checked: result.checks.wabaSubscriptions.checkedWabas,
                    })}
                  </span>
                  {result.checks.wabaSubscriptions.lines
                    .filter((line) => line.status !== "ok")
                    .map((line) => (
                      <span key={`${line.lineId}-${line.wabaId}`} className="break-words">
                        {line.lineName} · {line.wabaId} ·{" "}
                        {detailLabel(line.error) ??
                          t(`checkStatus.${line.status}`)}
                      </span>
                    ))}
                </div>
              ) : null,
            )}
            {renderCheck(t("metaDelivery"), result.checks.metaDelivery)}
          </div>
        </div>
      )}
    </div>
  );
}
