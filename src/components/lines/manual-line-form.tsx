"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  manualConnectSchema,
  manualReconnectSchema,
  type ManualConnectInput,
  type ManualReconnectInput,
} from "@/lib/lines/schema";

type ManualPayload = ManualConnectInput | ManualReconnectInput;

export interface ManualLineFormProps {
  mode: "connect" | "reconnect";
  initial?: {
    alias?: string | null;
    phoneNumberId?: string | null;
    wabaId?: string | null;
  };
  hasSavedVerifyToken?: boolean;
  submitting: boolean;
  serverError?: string | null;
  serverErrorDetails?: string | null;
  onSubmit: (payload: ManualPayload) => void | Promise<void>;
}

function fieldErrorKey(field: string | undefined, code: string | undefined): string {
  switch (field) {
    case "phone_number_id":
      return code === "required" ? "errPhoneIdRequired" : "errPhoneIdDigits";
    case "waba_id":
      return "errWabaIdDigits";
    case "access_token":
      return "errTokenRequired";
    case "pin":
      return "errPinDigits";
    case "alias":
      return "errAliasTooLong";
    default:
      return "errGeneric";
  }
}

export function ManualLineForm({
  mode,
  initial,
  hasSavedVerifyToken = false,
  submitting,
  serverError,
  serverErrorDetails,
  onSubmit,
}: ManualLineFormProps) {
  const t = useTranslations("Lines.manualForm");
  const ids = useId();
  const [alias, setAlias] = useState(initial?.alias ?? "");
  const [phoneNumberId, setPhoneNumberId] = useState(
    initial?.phoneNumberId ?? "",
  );
  const [wabaId, setWabaId] = useState(initial?.wabaId ?? "");
  const [accessToken, setAccessToken] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  const [pin, setPin] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [showVerify, setShowVerify] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const raw: Record<string, unknown> = {
      alias,
      waba_id: wabaId,
      access_token: accessToken,
      verify_token: verifyToken,
      pin,
    };
    if (mode === "connect") raw.phone_number_id = phoneNumberId;

    const parsed =
      mode === "connect"
        ? manualConnectSchema.safeParse(raw)
        : manualReconnectSchema.safeParse(raw);

    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] ? String(issue.path[0]) : undefined;
        if (field && !next[field]) {
          next[field] = t(fieldErrorKey(field, issue.message));
        }
      }
      setErrors(next);
      return;
    }
    setErrors({});
    void onSubmit(parsed.data as ManualPayload);
  }

  const fieldClassName = "flex flex-col gap-1.5";

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      {serverError && (
        <Alert variant="destructive">
          <AlertTitle>{t("serverErrorTitle")}</AlertTitle>
          <AlertDescription>
            <span>{serverError}</span>
            {serverErrorDetails && (
              <span className="mt-1 block text-xs break-all opacity-80">
                {serverErrorDetails}
              </span>
            )}
          </AlertDescription>
        </Alert>
      )}

      <div className={fieldClassName}>
        <Label htmlFor={`${ids}-alias`}>{t("alias")}</Label>
        <Input
          id={`${ids}-alias`}
          value={alias}
          onChange={(event) => setAlias(event.target.value)}
          placeholder={t("aliasPlaceholder")}
          maxLength={80}
          aria-invalid={Boolean(errors.alias)}
        />
        {errors.alias ? (
          <p className="text-xs text-destructive">{errors.alias}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{t("aliasHint")}</p>
        )}
      </div>

      <div className={fieldClassName}>
        <Label htmlFor={`${ids}-phone`}>{t("phoneNumberId")}</Label>
        <Input
          id={`${ids}-phone`}
          value={phoneNumberId}
          onChange={(event) => setPhoneNumberId(event.target.value)}
          placeholder={t("phoneNumberIdPlaceholder")}
          inputMode="numeric"
          autoComplete="off"
          readOnly={mode === "reconnect"}
          aria-invalid={Boolean(errors.phone_number_id)}
          className={mode === "reconnect" ? "bg-muted/40" : undefined}
        />
        {errors.phone_number_id ? (
          <p className="text-xs text-destructive">{errors.phone_number_id}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {mode === "reconnect"
              ? t("phoneNumberIdReconnectHint")
              : t("phoneNumberIdHint")}
          </p>
        )}
      </div>

      <div className={fieldClassName}>
        <Label htmlFor={`${ids}-waba`}>{t("wabaId")}</Label>
        <Input
          id={`${ids}-waba`}
          value={wabaId}
          onChange={(event) => setWabaId(event.target.value)}
          placeholder={t("wabaIdPlaceholder")}
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={Boolean(errors.waba_id)}
        />
        {errors.waba_id ? (
          <p className="text-xs text-destructive">{errors.waba_id}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{t("wabaIdHint")}</p>
        )}
      </div>

      <div className={fieldClassName}>
        <Label htmlFor={`${ids}-token`}>{t("accessToken")}</Label>
        <div className="relative">
          <Input
            id={`${ids}-token`}
            type={showToken ? "text" : "password"}
            value={accessToken}
            onChange={(event) => setAccessToken(event.target.value)}
            placeholder={t("accessTokenPlaceholder")}
            autoComplete="off"
            className="pr-10"
            aria-invalid={Boolean(errors.access_token)}
          />
          <button
            type="button"
            onClick={() => setShowToken((value) => !value)}
            aria-label={showToken ? t("hideToken") : t("showToken")}
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {showToken ? (
              <EyeOff className="size-4" aria-hidden />
            ) : (
              <Eye className="size-4" aria-hidden />
            )}
          </button>
        </div>
        {errors.access_token ? (
          <p className="text-xs text-destructive">{errors.access_token}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{t("accessTokenHint")}</p>
        )}
      </div>

      <div className={fieldClassName}>
        <Label htmlFor={`${ids}-verify`}>{t("verifyToken")}</Label>
        <div className="relative">
          <Input
            id={`${ids}-verify`}
            type={showVerify ? "text" : "password"}
            value={verifyToken}
            onChange={(event) => setVerifyToken(event.target.value)}
            placeholder={t("verifyTokenPlaceholder")}
            autoComplete="off"
            className="pr-10"
          />
          <button
            type="button"
            onClick={() => setShowVerify((value) => !value)}
            aria-label={showVerify ? t("hideToken") : t("showToken")}
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {showVerify ? (
              <EyeOff className="size-4" aria-hidden />
            ) : (
              <Eye className="size-4" aria-hidden />
            )}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          {mode === "reconnect" && hasSavedVerifyToken
            ? t("verifyTokenSavedHint")
            : t("verifyTokenHint")}
        </p>
      </div>

      <div className={fieldClassName}>
        <Label htmlFor={`${ids}-pin`}>
          {t("pin")}
          <span className="text-xs font-normal text-muted-foreground">
            {t("pinOptional")}
          </span>
        </Label>
        <Input
          id={`${ids}-pin`}
          value={pin}
          onChange={(event) =>
            setPin(event.target.value.replace(/\D/g, "").slice(0, 6))
          }
          placeholder={t("pinPlaceholder")}
          inputMode="numeric"
          maxLength={6}
          autoComplete="off"
          className="tracking-[0.35em]"
          aria-invalid={Boolean(errors.pin)}
        />
        {errors.pin ? (
          <p className="text-xs text-destructive">{errors.pin}</p>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("pinHint")}
          </p>
        )}
      </div>

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <KeyRound className="size-3.5 shrink-0" aria-hidden />
          {t("tokenSecurityNote")}
        </p>
        <Button type="submit" disabled={submitting} className="sm:min-w-36">
          {submitting
            ? t("submitting")
            : mode === "connect"
              ? t("connectButton")
              : t("reconnectButton")}
        </Button>
      </div>
    </form>
  );
}
