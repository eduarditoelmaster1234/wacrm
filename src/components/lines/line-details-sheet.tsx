"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Archive,
  Check,
  Copy,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Unplug,
  X,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Separator } from "@/components/ui/separator";
import { GatedButton } from "@/components/ui/gated-button";
import { cn } from "@/lib/utils";
import { parseMessagingLimit } from "@/lib/whatsapp/phone-health";
import type { LineView } from "@/lib/lines/types";
import { LineStatusBadge } from "./line-status-badge";

interface LineDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  line: LineView | null;
  canManage: boolean;
  registerRequestId?: number;
  onReconnect: (line: LineView) => void;
  onChanged: () => Promise<void> | void;
}

const QUALITY_DOT: Record<string, string> = {
  GREEN: "bg-status-good",
  YELLOW: "bg-status-warning",
  RED: "bg-status-critical",
  NA: "bg-muted-foreground/60",
};

export function LineDetailsSheet({
  open,
  onOpenChange,
  line,
  canManage,
  registerRequestId = 0,
  onReconnect,
  onChanged,
}: LineDetailsSheetProps) {
  const t = useTranslations("Lines");
  const format = useFormatter();
  const [busy, setBusy] = useState<string | null>(null);
  const [aliasInput, setAliasInput] = useState("");
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [registerPin, setRegisterPin] = useState("");
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [registerDetail, setRegisterDetail] = useState<string | null>(null);
  const [registerBusy, setRegisterBusy] = useState(false);
  const handledRegisterRequest = useRef(0);

  useEffect(() => {
    setAliasInput(line?.alias ?? "");
    setAliasError(null);
    setConfirmArchive(false);
    setRegisterOpen(false);
    setRegisterPin("");
    setRegisterError(null);
    setRegisterDetail(null);
  }, [line?.id, line?.alias]);

  useEffect(() => {
    if (!open || !line || registerRequestId <= handledRegisterRequest.current) return;
    handledRegisterRequest.current = registerRequestId;
    if (line.isArchived) return;
    setRegisterError(null);
    setRegisterDetail(null);
    setRegisterOpen(true);
  }, [registerRequestId, open, line]);

  if (!line) return null;

  const dateText = (value: string | null | undefined): string => {
    if (!value) return t("meta.notAvailable");
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return t("meta.notAvailable");
    return format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  };

  const qualityKey = (() => {
    const value = (line.qualityRating ?? "").toUpperCase();
    if (value === "GREEN") return "qualityGreen";
    if (value === "YELLOW") return "qualityYellow";
    if (value === "RED") return "qualityRed";
    if (value === "NA") return "qualityUnknown";
    return "notAvailable";
  })();

  const nameStatusLabel = (() => {
    const value = (line.nameStatus ?? "").toUpperCase();
    switch (value) {
      case "APPROVED":
        return t("meta.nameApproved");
      case "AVAILABLE_WITHOUT_REVIEW":
        return t("meta.nameAvailableWithoutReview");
      case "PENDING_REVIEW":
        return t("meta.namePending");
      case "DECLINED":
        return t("meta.nameDeclined");
      case "EXPIRED":
        return t("meta.nameExpired");
      case "NONE":
        return t("meta.nameNone");
      default:
        return value || t("meta.notAvailable");
    }
  })();

  const limitLabel = (() => {
    if (!line.messagingLimit) return t("meta.notAvailable");
    const parsed = parseMessagingLimit(line.messagingLimit);
    if (!parsed) return line.messagingLimit;
    if (parsed.kind === "unlimited") return t("meta.limitUnlimited");
    return t("meta.limitPerDay", {
      count: format.number(parsed.perDay, { notation: "compact" }),
    });
  })();

  const originLabel =
    line.origin === "embedded_signup"
      ? t("origin.embedded_signup")
      : t("origin.manual");

  async function copyValue(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("actions.copied"));
    } catch {
      toast.error(t("actions.copyFailed"));
    }
  }

  async function handleSync() {
    setBusy("sync");
    try {
      const res = await fetch(`/api/lines/${line!.id}/sync`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t("toast.syncFailed"));
      } else {
        toast.success(t("toast.lineSynced"));
      }
      await onChanged();
    } catch {
      toast.error(t("toast.syncFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveAlias() {
    const trimmed = aliasInput.trim();
    if (trimmed.length > 80) {
      setAliasError(t("manualForm.errAliasTooLong"));
      return;
    }
    if (trimmed === (line!.alias ?? "")) return;
    setBusy("alias");
    setAliasError(null);
    try {
      const res = await fetch(`/api/lines/${line!.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alias: trimmed || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t("toast.aliasFailed"));
        return;
      }
      toast.success(t("toast.aliasUpdated"));
      await onChanged();
    } catch {
      toast.error(t("toast.aliasFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function handleArchiveToggle(action: "archive" | "restore") {
    setBusy(action);
    try {
      const res = await fetch(`/api/lines/${line!.id}/${action}`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t("toast.updateFailed"));
        return;
      }
      setConfirmArchive(false);
      toast.success(
        action === "archive" ? t("toast.archived") : t("toast.restored"),
      );
      await onChanged();
      onOpenChange(false);
    } catch {
      toast.error(t("toast.updateFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function handleRegister() {
    if (!/^\d{6}$/.test(registerPin)) {
      setRegisterError(t("reRegister.pinError"));
      return;
    }
    setRegisterBusy(true);
    setRegisterError(null);
    setRegisterDetail(null);
    try {
      const res = await fetch(`/api/lines/${line!.id}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: registerPin }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRegisterError(data.error || t("toast.registerFailed"));
        if (data.meta && typeof data.meta === "object") {
          const meta = data.meta as Record<string, unknown>;
          const parts = [
            typeof meta.step === "string" ? meta.step : null,
            typeof meta.code === "number" ? `code ${meta.code}` : null,
            typeof meta.fbtrace_id === "string" ? meta.fbtrace_id : null,
          ].filter(Boolean);
          setRegisterDetail(parts.length > 0 ? parts.join(" · ") : null);
        }
        return;
      }
      toast.success(t("toast.registered"));
      setRegisterOpen(false);
      setRegisterPin("");
      await onChanged();
    } catch {
      setRegisterError(t("toast.registerFailed"));
    } finally {
      setRegisterBusy(false);
    }
  }

  const infoRow = (label: string, value: React.ReactNode) => (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words text-foreground">{value}</dd>
    </div>
  );

  const idRow = (label: string, value: string | null) =>
    infoRow(
      label,
      value ? (
        <span className="flex items-center gap-1.5">
          <code className="rounded bg-card-2/70 px-1.5 py-0.5 font-mono text-xs">
            {value}
          </code>
          <button
            type="button"
            onClick={() => copyValue(value)}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={t("actions.copyValue", { label })}
          >
            <Copy className="size-3.5" aria-hidden />
          </button>
        </span>
      ) : (
        <span className="text-muted-foreground">{t("meta.notAvailable")}</span>
      ),
    );

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-y-auto sm:max-w-xl"
        >
          <SheetHeader className="border-b border-border px-5 py-4">
            <div className="flex flex-wrap items-center gap-2 pr-8">
              <SheetTitle className="text-lg">{line.displayName}</SheetTitle>
              <LineStatusBadge status={line.status} />
              {line.isArchived && (
                <Badge variant="secondary">{t("status.archived")}</Badge>
              )}
            </div>
            <SheetDescription>
              {line.displayPhoneNumber || line.phoneNumberId}
            </SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-5 px-5 py-4">
            {line.isArchived && (
              <Alert className="border-status-warning/40 bg-status-warning/10">
                <AlertDescription className="text-status-warning">
                  {t("details.archivedBanner")}
                </AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap gap-2">
              <GatedButton
                canAct={canManage}
                gateReason={t("actions.gateReason")}
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSync}
                disabled={busy === "sync"}
              >
                {busy === "sync" ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <RefreshCw aria-hidden />
                )}
                {t("actions.reviewStatus")}
              </GatedButton>
              <GatedButton
                canAct={canManage}
                gateReason={t("actions.gateReason")}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onReconnect(line)}
              >
                <Unplug aria-hidden />
                {t("actions.reconnect")}
              </GatedButton>
              <GatedButton
                canAct={canManage}
                gateReason={t("actions.gateReason")}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setRegisterError(null);
                  setRegisterDetail(null);
                  setRegisterOpen(true);
                }}
                disabled={line.isArchived}
              >
                <ShieldAlert aria-hidden />
                {t("actions.reRegister")}
              </GatedButton>
              {line.isArchived ? (
                <GatedButton
                  canAct={canManage}
                  gateReason={t("actions.gateReason")}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmArchive(true)}
                  disabled={busy === "restore"}
                >
                  <RotateCcw aria-hidden />
                  {t("actions.restore")}
                </GatedButton>
              ) : (
                <GatedButton
                  canAct={canManage}
                  gateReason={t("actions.gateReason")}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmArchive(true)}
                  disabled={busy === "archive"}
                >
                  <Archive aria-hidden />
                  {t("actions.archive")}
                </GatedButton>
              )}
            </div>

            <section className="flex flex-col gap-3">
              <h3 className="font-heading text-sm font-semibold text-foreground">
                {t("details.identification")}
              </h3>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="line-alias">{t("details.alias")}</Label>
                <div className="flex gap-2">
                  <Input
                    id="line-alias"
                    value={aliasInput}
                    onChange={(event) => setAliasInput(event.target.value)}
                    placeholder={t("actions.aliasPlaceholder")}
                    maxLength={80}
                    disabled={!canManage || busy === "alias"}
                    aria-invalid={Boolean(aliasError)}
                  />
                  <GatedButton
                    canAct={canManage}
                    gateReason={t("actions.gateReason")}
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t("actions.saveAlias")}
                    title={t("actions.saveAlias")}
                    onClick={handleSaveAlias}
                    disabled={
                      busy === "alias" ||
                      aliasInput.trim() === (line.alias ?? "")
                    }
                  >
                    {busy === "alias" ? (
                      <Loader2 className="animate-spin" aria-hidden />
                    ) : (
                      <Check aria-hidden />
                    )}
                  </GatedButton>
                </div>
                {aliasError ? (
                  <p className="text-xs text-destructive">{aliasError}</p>
                ) : (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Pencil className="size-3" aria-hidden />
                    {t("details.aliasHint")}
                  </p>
                )}
              </div>

              <dl className="grid gap-3 sm:grid-cols-2">
                {infoRow(
                  t("details.phone"),
                  line.displayPhoneNumber ? (
                    line.displayPhoneNumber
                  ) : (
                    <span className="text-muted-foreground">
                      {t("meta.notAvailable")}
                    </span>
                  ),
                )}
                {infoRow(
                  t("details.verifiedName"),
                  line.verifiedName || (
                    <span className="text-muted-foreground">
                      {t("meta.notAvailable")}
                    </span>
                  ),
                )}
                {infoRow(
                  t("details.origin"),
                  <Badge variant="outline">{originLabel}</Badge>,
                )}
                {infoRow(
                  t("details.businessPortfolio"),
                  line.businessPortfolioName ||
                    line.businessPortfolioId || (
                      <span className="text-muted-foreground">
                        {t("meta.notAvailable")}
                      </span>
                    ),
                )}
              </dl>
              <dl className="grid gap-3 sm:grid-cols-2">
                {idRow(t("details.phoneNumberId"), line.phoneNumberId)}
                {idRow(t("details.wabaId"), line.wabaId)}
                {line.businessPortfolioId &&
                  line.businessPortfolioName &&
                  idRow(
                    t("details.businessPortfolioId"),
                    line.businessPortfolioId,
                  )}
              </dl>
            </section>

            <Separator />

            <section className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-heading text-sm font-semibold text-foreground">
                  {t("details.statusSection")}
                </h3>
                <span className="text-xs text-muted-foreground">
                  {t("meta.sourceDerived")}
                </span>
              </div>
              <dl className="grid gap-3 sm:grid-cols-2">
                {infoRow(
                  t("details.derivedStatus"),
                  <span className="flex items-center gap-2">
                    <LineStatusBadge status={line.status} />
                  </span>,
                )}
                {infoRow(
                  t("details.metaStatusRaw"),
                  line.metaStatus || (
                    <span className="text-muted-foreground">
                      {t("meta.notAvailable")}
                    </span>
                  ),
                )}
              </dl>
              <p className="rounded-lg border border-border bg-card-2/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                {t("details.statusExplanation")}
              </p>
            </section>

            <Separator />

            <section className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-heading text-sm font-semibold text-foreground">
                  {t("details.metaInfo")}
                </h3>
                <span className="text-xs text-muted-foreground">
                  {t("meta.sourceMeta")}
                </span>
              </div>
              <dl className="grid gap-3 sm:grid-cols-2">
                {infoRow(
                  t("meta.quality"),
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        QUALITY_DOT[(line.qualityRating ?? "").toUpperCase()] ??
                          "bg-muted-foreground/60",
                      )}
                    />
                    {t(`meta.${qualityKey}`)}
                  </span>,
                )}
                {infoRow(t("meta.limit"), limitLabel)}
                {infoRow(t("meta.nameStatus"), nameStatusLabel)}
                {infoRow(
                  t("meta.codeVerification"),
                  line.codeVerificationStatus === "VERIFIED"
                    ? t("meta.verified")
                    : line.codeVerificationStatus
                      ? t("meta.unverified")
                      : t("meta.notAvailable"),
                )}
                {infoRow(t("meta.lastSync"), dateText(line.lastSyncedAt))}
                {infoRow(
                  t("meta.registration"),
                  line.registered ? (
                    <span className="flex flex-col gap-0.5">
                      <span className="text-status-good">
                        {t("meta.registered")}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {dateText(line.registeredAt)}
                      </span>
                    </span>
                  ) : (
                    <span className="text-status-warning">
                      {t("meta.notRegistered")}
                    </span>
                  ),
                )}
                {line.subscribedAppsAt &&
                  infoRow(
                    t("meta.subscribedApps"),
                    dateText(line.subscribedAppsAt),
                  )}
              </dl>
              {line.lastRegistrationError && (
                <Alert className="border-status-warning/40 bg-status-warning/10">
                  <AlertTitle className="text-status-warning">
                    {t("meta.lastRegistrationError")}
                  </AlertTitle>
                  <AlertDescription className="text-xs break-words text-muted-foreground">
                    {line.lastRegistrationError}
                  </AlertDescription>
                </Alert>
              )}
              {line.lastSyncError && (
                <Alert className="border-status-warning/40 bg-status-warning/10">
                  <AlertTitle className="text-status-warning">
                    {t("meta.lastSyncError")}
                  </AlertTitle>
                  <AlertDescription className="text-xs break-words text-muted-foreground">
                    {line.lastSyncError === "token_decryption_failed"
                      ? t("meta.tokenDecryptFailed")
                      : line.lastSyncError}
                  </AlertDescription>
                </Alert>
              )}
            </section>

            <Separator />

            <section className="flex flex-col gap-3">
              <h3 className="font-heading text-sm font-semibold text-foreground">
                {t("details.activitySection")}
              </h3>
              <dl className="grid gap-3 sm:grid-cols-2">
                {infoRow(
                  t("activity.conversations"),
                  t("activity.conversationsCount", {
                    count: format.number(line.conversationCount),
                  }),
                )}
                {infoRow(t("activity.lastMessage"), dateText(line.lastMessageAt))}
                {infoRow(
                  t("activity.lastActivity"),
                  dateText(
                    [line.lastMessageAt, line.updatedAt]
                      .filter((value): value is string => Boolean(value))
                      .sort()
                      .at(-1) ?? null,
                  ),
                )}
                {infoRow(
                  t("details.createdAt"),
                  dateText(line.createdAt),
                )}
              </dl>
            </section>
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmArchive} onOpenChange={setConfirmArchive}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {line.isArchived
                ? t("archive.restoreConfirmTitle")
                : t("archive.confirmTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {line.isArchived
                ? t("archive.restoreConfirmDescription")
                : t("archive.confirmDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== null}>
              {t("archive.cancelButton")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void handleArchiveToggle(line.isArchived ? "restore" : "archive");
              }}
              disabled={busy !== null}
            >
              {line.isArchived
                ? t("archive.restoreConfirmButton")
                : t("archive.confirmButton")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={registerOpen} onOpenChange={setRegisterOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("reRegister.title")}</DialogTitle>
            <DialogDescription>{t("reRegister.description")}</DialogDescription>
          </DialogHeader>
          <Alert className="border-status-warning/40 bg-status-warning/10">
            <AlertTitle className="text-status-warning">
              {t("reRegister.warningTitle")}
            </AlertTitle>
            <AlertDescription className="text-muted-foreground">
              {t("reRegister.warning")}
            </AlertDescription>
          </Alert>
          {registerError && (
            <Alert variant="destructive">
              <AlertTitle>{t("reRegister.failedTitle")}</AlertTitle>
              <AlertDescription>
                <span>{registerError}</span>
                {registerDetail && (
                  <span className="mt-1 block text-xs break-all opacity-80">
                    {registerDetail}
                  </span>
                )}
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="register-pin">{t("reRegister.pinLabel")}</Label>
            <Input
              id="register-pin"
              value={registerPin}
              onChange={(event) =>
                setRegisterPin(
                  event.target.value.replace(/\D/g, "").slice(0, 6),
                )
              }
              inputMode="numeric"
              maxLength={6}
              autoComplete="off"
              placeholder={t("reRegister.pinPlaceholder")}
              className="tracking-[0.35em]"
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("reRegister.pinHint")}
            </p>
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-border pt-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setRegisterOpen(false)}
              disabled={registerBusy}
            >
              <X aria-hidden />
              {t("reRegister.cancelButton")}
            </Button>
            <Button
              type="button"
              onClick={handleRegister}
              disabled={registerBusy}
            >
              {registerBusy && (
                <Loader2 className="animate-spin" aria-hidden />
              )}
              {t("reRegister.confirmButton")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
