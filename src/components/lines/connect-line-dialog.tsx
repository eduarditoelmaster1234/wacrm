"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, ShieldCheck } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup } from "@/components/ui/radio-group";
import { RadioOptionCard } from "@/components/ui/radio-option-card";
import type {
  EmbeddedConfigResponse,
  LineView,
} from "@/lib/lines/types";
import type { ManualConnectInput, ManualReconnectInput } from "@/lib/lines/schema";
import {
  useEmbeddedSignup,
  type EmbeddedExchangePayload,
  type EmbeddedFlowError,
} from "./use-embedded-signup";
import { ManualLineForm } from "./manual-line-form";

export interface ConnectSuccessMeta {
  saved?: boolean;
  registered?: boolean;
  registration_skipped?: boolean;
  registration_error?: string | null;
}

interface ConnectLineDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "connect" | "reconnect";
  line?: LineView | null;
  onSuccess: (line: LineView, meta?: ConnectSuccessMeta) => void;
}

function metaDetailText(
  meta: unknown,
  t: ReturnType<typeof useTranslations<"Lines.connect">>,
): string | null {
  if (!meta || typeof meta !== "object") return null;
  const data = meta as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof data.step === "string" && data.step) {
    parts.push(t("metaDetailStep", { step: data.step }));
  }
  if (typeof data.code === "number" || typeof data.code === "string") {
    const sub =
      typeof data.subcode === "number" || typeof data.subcode === "string"
        ? `/${data.subcode}`
        : "";
    parts.push(t("metaDetailCode", { code: `${data.code}${sub}` }));
  }
  if (typeof data.fbtrace_id === "string" && data.fbtrace_id) {
    parts.push(t("metaDetailTrace", { trace: data.fbtrace_id }));
  }
  if (parts.length === 0 && typeof data.message === "string" && data.message) {
    parts.push(data.message);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function ConnectLineDialog({
  open,
  onOpenChange,
  mode,
  line,
  onSuccess,
}: ConnectLineDialogProps) {
  const t = useTranslations("Lines.connect");
  const tManual = useTranslations("Lines.manualForm");

  const [config, setConfig] = useState<EmbeddedConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [configFailed, setConfigFailed] = useState(false);

  const [method, setMethod] = useState<"embedded" | "manual">("embedded");
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualMeta, setManualMeta] = useState<string | null>(null);

  const [embeddedAlias, setEmbeddedAlias] = useState("");
  const [embeddedPin, setEmbeddedPin] = useState("");
  const [embeddedVerifyToken, setEmbeddedVerifyToken] = useState("");
  const [embeddedError, setEmbeddedError] = useState<string | null>(null);
  const [embeddedDetail, setEmbeddedDetail] = useState<string | null>(null);
  const [embeddedNotice, setEmbeddedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setManualError(null);
    setManualMeta(null);
    setEmbeddedError(null);
    setEmbeddedDetail(null);
    setEmbeddedNotice(null);
    setEmbeddedAlias(line?.alias ?? "");
    setEmbeddedPin("");
    setEmbeddedVerifyToken("");
    setManualSubmitting(false);
    if (mode === "reconnect" && line) {
      setMethod(line.origin === "embedded_signup" ? "embedded" : "manual");
    } else {
      setMethod("embedded");
    }
  }, [open, mode, line]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setConfigLoading(true);
    setConfigFailed(false);
    fetch("/api/lines/embedded/config", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("config_failed");
        return (await res.json()) as EmbeddedConfigResponse;
      })
      .then((data) => {
        if (!cancelled) setConfig(data);
      })
      .catch(() => {
        if (!cancelled) {
          setConfig(null);
          setConfigFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setConfigLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleEmbeddedCompleted = useCallback(
    async (payload: EmbeddedExchangePayload) => {
      setEmbeddedError(null);
      setEmbeddedDetail(null);
      setEmbeddedNotice(null);
      try {
        const body: Record<string, unknown> = {
          code: payload.code,
          phone_number_id: payload.phone_number_id,
          waba_id: payload.waba_id,
          business_id: payload.business_id,
          pin: embeddedPin.trim() || null,
          alias: embeddedAlias.trim() || null,
          verify_token: embeddedVerifyToken.trim() || null,
        };
        if (mode === "reconnect" && line) body.line_id = line.id;

        const res = await fetch("/api/lines/embedded/exchange", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setEmbeddedError(data.error || t("genericError"));
          setEmbeddedDetail(metaDetailText(data.meta, t));
          return;
        }
        if (!data.line) {
          setEmbeddedError(t("genericError"));
          return;
        }
        onSuccess(data.line as LineView, data as ConnectSuccessMeta);
        onOpenChange(false);
      } catch {
        setEmbeddedError(t("networkError"));
      }
    },
    [
      embeddedAlias,
      embeddedPin,
      embeddedVerifyToken,
      line,
      mode,
      onOpenChange,
      onSuccess,
      t,
    ],
  );

  const handleEmbeddedError = useCallback(
    (error: EmbeddedFlowError) => {
      setEmbeddedNotice(null);
      if (error.kind === "server") {
        setEmbeddedError(error.message || t("genericError"));
        return;
      }
      if (error.kind === "sdk") {
        setEmbeddedError(t("embeddedErrors.sdk"));
        setEmbeddedDetail(error.message ?? null);
        return;
      }
      if (error.kind === "flow") {
        setEmbeddedError(t("embeddedErrors.flow"));
        const parts = [
          error.message,
          error.code !== undefined ? `[${error.code}]` : null,
          error.step,
          error.sessionId,
        ].filter(Boolean);
        setEmbeddedDetail(parts.length > 0 ? parts.join(" · ") : null);
        return;
      }
      setEmbeddedError(t("embeddedErrors.incomplete"));
      setEmbeddedDetail(
        error.message === "missing_assets"
          ? t("embeddedErrors.missingAssets")
          : error.message === "missing_code"
            ? t("embeddedErrors.missingCode")
            : (error.message ?? null),
      );
    },
    [t],
  );

  const handleEmbeddedCancel = useCallback(
    (step?: string) => {
      setEmbeddedError(null);
      setEmbeddedDetail(null);
      setEmbeddedNotice(
        step
          ? t("embeddedCancelledWithStep", { step })
          : t("embeddedCancelled"),
      );
    },
    [t],
  );

  const { phase, start, reset } = useEmbeddedSignup({
    config,
    onCompleted: handleEmbeddedCompleted,
    onCancel: handleEmbeddedCancel,
    onError: handleEmbeddedError,
  });

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  function handleLaunch() {
    if (!config?.enabled) return;
    setEmbeddedError(null);
    setEmbeddedDetail(null);
    setEmbeddedNotice(null);
    if (embeddedAlias.trim().length > 80) {
      setEmbeddedError(tManual("errAliasTooLong"));
      return;
    }
    if (embeddedPin.trim() && !/^\d{6}$/.test(embeddedPin.trim())) {
      setEmbeddedError(tManual("errPinDigits"));
      return;
    }
    void start();
  }

  async function handleManualSubmit(
    payload: ManualConnectInput | ManualReconnectInput,
  ) {
    setManualSubmitting(true);
    setManualError(null);
    setManualMeta(null);
    try {
      const url =
        mode === "reconnect" && line
          ? `/api/lines/${line.id}/reconnect`
          : "/api/lines";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setManualError(data.error || t("genericError"));
        setManualMeta(metaDetailText(data.meta, t));
        return;
      }
      if (!data.line) {
        setManualError(t("genericError"));
        return;
      }
      onSuccess(data.line as LineView, data as ConnectSuccessMeta);
      onOpenChange(false);
    } catch {
      setManualError(t("networkError"));
    } finally {
      setManualSubmitting(false);
    }
  }

  const title =
    mode === "reconnect"
      ? t("reconnectTitle")
      : t("title");
  const description =
    mode === "reconnect"
      ? method === "embedded"
        ? t("reconnectEmbeddedDescription")
        : t("reconnectManualDescription")
      : t("description");

  const embeddedConfigured = Boolean(config?.enabled);
  const embeddedBusy =
    phase === "loading" || phase === "connecting" || phase === "processing";

  const missingLabels = useMemo(() => {
    if (!config) return [];
    return config.missing.map((item) =>
      item === "app_id"
        ? t("missingAppId")
        : item === "config_id"
          ? t("missingConfigId")
          : t("missingAppSecret"),
    );
  }, [config, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {mode === "connect" && (
          <RadioGroup
            value={method}
            onValueChange={(value) =>
              setMethod(value === "manual" ? "manual" : "embedded")
            }
            aria-label={t("modeLabel")}
            name="connection_method"
            className="gap-2 sm:grid-cols-2"
          >
            <RadioOptionCard
              value="embedded"
              selected={method === "embedded"}
              title={t("embeddedTitle")}
              description={t("embeddedDescription")}
              trailing={
                <Badge variant="success">{t("embeddedRecommended")}</Badge>
              }
            />
            <RadioOptionCard
              value="manual"
              selected={method === "manual"}
              title={t("manualTitle")}
              description={t("manualDescription")}
            />
          </RadioGroup>
        )}

        {method === "embedded" ? (
          <div className="flex flex-col gap-4">
            {mode === "reconnect" && (
              <Alert className="border-status-warning/40 bg-status-warning/10">
                <AlertTitle className="text-status-warning">
                  {t("reconnectEmbeddedWarningTitle")}
                </AlertTitle>
                <AlertDescription className="text-muted-foreground">
                  {t("reconnectEmbeddedWarning")}
                </AlertDescription>
              </Alert>
            )}

            {configLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {t("loadingConfig")}
              </div>
            ) : !embeddedConfigured ? (
              <Alert className="border-border bg-card-2/40">
                <AlertTitle className="flex items-center gap-2 text-foreground">
                  <ShieldCheck className="size-4 text-brand-cyan" aria-hidden />
                  {t("embeddedPendingTitle")}
                </AlertTitle>
                <AlertDescription className="flex flex-col gap-2 text-muted-foreground">
                  <span>
                    {configFailed
                      ? t("embeddedConfigFailed")
                      : t("embeddedPendingDescription")}
                  </span>
                  {missingLabels.length > 0 && (
                    <ul className="list-disc space-y-1 pl-4 text-xs">
                      {missingLabels.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )}
                  <p className="text-xs leading-relaxed">
                    {t("embeddedPendingRequirements")}
                  </p>
                </AlertDescription>
              </Alert>
            ) : (
              <>
                {embeddedNotice && (
                  <Alert>
                    <AlertDescription>{embeddedNotice}</AlertDescription>
                  </Alert>
                )}
                {embeddedError && (
                  <Alert variant="destructive">
                    <AlertTitle>{t("embeddedErrorTitle")}</AlertTitle>
                    <AlertDescription>
                      <span>{embeddedError}</span>
                      {embeddedDetail && (
                        <span className="mt-1 block text-xs break-all opacity-80">
                          {embeddedDetail}
                        </span>
                      )}
                    </AlertDescription>
                  </Alert>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="embedded-alias">
                      {t("embeddedAlias")}
                    </Label>
                    <Input
                      id="embedded-alias"
                      value={embeddedAlias}
                      onChange={(event) => setEmbeddedAlias(event.target.value)}
                      placeholder={t("embeddedAliasPlaceholder")}
                      maxLength={80}
                      disabled={embeddedBusy}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="embedded-pin">{t("embeddedPin")}</Label>
                    <Input
                      id="embedded-pin"
                      value={embeddedPin}
                      onChange={(event) =>
                        setEmbeddedPin(
                          event.target.value.replace(/\D/g, "").slice(0, 6),
                        )
                      }
                      placeholder={t("embeddedPinPlaceholder")}
                      inputMode="numeric"
                      maxLength={6}
                      autoComplete="off"
                      disabled={embeddedBusy}
                      className="tracking-[0.35em]"
                    />
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t("embeddedPinHint")}
                    </p>
                  </div>
                  <div className="flex flex-col gap-1.5 sm:col-span-2">
                    <Label htmlFor="embedded-verify">
                      {t("embeddedVerifyToken")}
                    </Label>
                    <Input
                      id="embedded-verify"
                      value={embeddedVerifyToken}
                      onChange={(event) =>
                        setEmbeddedVerifyToken(event.target.value)
                      }
                      placeholder={t("embeddedVerifyTokenPlaceholder")}
                      autoComplete="off"
                      disabled={embeddedBusy}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t("embeddedVerifyTokenHint")}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-muted-foreground">
                    {t("embeddedStepNote")}
                  </p>
                  <Button
                    type="button"
                    onClick={handleLaunch}
                    disabled={embeddedBusy}
                    className="sm:min-w-44"
                  >
                    {embeddedBusy && (
                      <Loader2 className="animate-spin" aria-hidden data-icon="inline-start" />
                    )}
                    {phase === "loading"
                      ? t("embeddedLoadingSdk")
                      : phase === "connecting"
                        ? t("embeddedConnecting")
                        : phase === "processing"
                          ? t("embeddedProcessing")
                          : mode === "reconnect"
                            ? t("reconnectEmbeddedLaunch")
                            : t("embeddedLaunch")}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {mode === "reconnect" && line && (
              <Alert className="border-border bg-card-2/40">
                <AlertDescription className="text-muted-foreground">
                  {t("reconnectManualDescription")}
                </AlertDescription>
              </Alert>
            )}
            <ManualLineForm
              mode={mode === "reconnect" ? "reconnect" : "connect"}
              initial={{
                alias: line?.alias ?? null,
                phoneNumberId: line?.phoneNumberId ?? null,
                wabaId: line?.wabaId ?? null,
              }}
              hasSavedVerifyToken={Boolean(line?.hasVerifyToken)}
              submitting={manualSubmitting}
              serverError={manualError}
              serverErrorDetails={manualMeta}
              onSubmit={handleManualSubmit}
            />
          </div>
        )}

        <div className="flex justify-end border-t border-border pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={embeddedBusy || manualSubmitting}
          >
            {t("close")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
