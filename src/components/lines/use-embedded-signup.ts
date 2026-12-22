"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EmbeddedConfigResponse } from "@/lib/lines/types";

interface FacebookLoginResponse {
  authResponse?: { code?: string } | null;
  status?: string;
}

interface FacebookSdk {
  init(options: Record<string, unknown>): void;
  login(
    callback: (response: FacebookLoginResponse) => void,
    options: Record<string, unknown>,
  ): void;
}

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

export interface EmbeddedSessionData {
  phone_number_id?: unknown;
  waba_id?: unknown;
  waba_ids?: unknown;
  business_id?: unknown;
  current_step?: unknown;
  error_message?: unknown;
  error_code?: unknown;
  session_id?: unknown;
}

export interface EmbeddedExchangePayload {
  code: string;
  phone_number_id: string;
  waba_id: string;
  business_id: string | null;
}

export type EmbeddedFlowErrorKind = "sdk" | "flow" | "incomplete" | "server";

export interface EmbeddedFlowError {
  kind: EmbeddedFlowErrorKind;
  message?: string;
  code?: string | number;
  step?: string;
  sessionId?: string;
}

type EmbeddedPhase = "idle" | "loading" | "connecting" | "processing";

let cachedSdkKey = "";
let cachedSdkPromise: Promise<FacebookSdk> | null = null;

function loadFacebookSdk(appId: string, version: string): Promise<FacebookSdk> {
  const key = `${appId}:${version}`;
  if (cachedSdkPromise && cachedSdkKey === key) return cachedSdkPromise;

  cachedSdkKey = key;
  cachedSdkPromise = new Promise<FacebookSdk>((resolve, reject) => {
    const fail = (reason: string) => reject(new Error(reason));
    const timeout = window.setTimeout(() => fail("sdk_load_timeout"), 10_000);

    const finish = () => {
      const FB = window.FB;
      if (!FB || typeof FB.init !== "function") {
        window.clearTimeout(timeout);
        fail("sdk_unavailable");
        return;
      }
      try {
        FB.init({
          appId,
          autoLogAppEvents: true,
          xfbml: true,
          version,
        });
        window.clearTimeout(timeout);
        resolve(FB);
      } catch (err) {
        window.clearTimeout(timeout);
        reject(err);
      }
    };

    if (window.FB) {
      finish();
      return;
    }

    window.fbAsyncInit = finish;
    const existing = document.getElementById(
      "facebook-jssdk",
    ) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", finish, { once: true });
      existing.addEventListener(
        "error",
        () => {
          window.clearTimeout(timeout);
          fail("sdk_load_failed");
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.id = "facebook-jssdk";
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => {
      window.clearTimeout(timeout);
      fail("sdk_load_failed");
    };
    document.head.appendChild(script);
  });

  return cachedSdkPromise;
}

export interface UseEmbeddedSignupOptions {
  config: EmbeddedConfigResponse | null;
  onCompleted: (payload: EmbeddedExchangePayload) => Promise<void>;
  onCancel?: (step?: string) => void;
  onError?: (error: EmbeddedFlowError) => void;
}

/**
 * Official WhatsApp Embedded Signup v4 launcher.
 *
 * v4 selects its version through the Facebook Login for Business
 * configuration (`config_id`) and the `WA_EMBEDDED_SIGNUP` message event.
 * `sessionInfoVersion` is intentionally NOT sent (v3 is deprecated and v4
 * ignores it).
 */
export function useEmbeddedSignup(options: UseEmbeddedSignupOptions) {
  const [phase, setPhase] = useState<EmbeddedPhase>("idle");
  const phaseRef = useRef<EmbeddedPhase>("idle");
  const activeRef = useRef(false);
  const completedRef = useRef(false);
  const codeRef = useRef<string | null>(null);
  const sessionRef = useRef<EmbeddedSessionData | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const setPhaseSafe = useCallback((next: EmbeddedPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const stop = useCallback(() => {
    activeRef.current = false;
    clearTimer();
  }, [clearTimer]);

  const finishError = useCallback(
    (error: EmbeddedFlowError) => {
      stop();
      setPhaseSafe("idle");
      optionsRef.current.onError?.(error);
    },
    [setPhaseSafe, stop],
  );

  const maybeComplete = useCallback(() => {
    const code = codeRef.current;
    const data = sessionRef.current;
    if (!code || !data || completedRef.current || !activeRef.current) return;

    const phone =
      typeof data.phone_number_id === "string" ? data.phone_number_id : "";
    let waba = typeof data.waba_id === "string" ? data.waba_id : "";
    if (!waba && Array.isArray(data.waba_ids)) {
      const first = data.waba_ids.find(
        (value): value is string => typeof value === "string" && value.length > 0,
      );
      if (first) waba = first;
    }
    if (!phone || !waba) {
      finishError({ kind: "incomplete", message: "missing_assets" });
      return;
    }

    completedRef.current = true;
    stop();
    clearTimer();
    setPhaseSafe("processing");
    const business =
      typeof data.business_id === "string" && data.business_id
        ? data.business_id
        : null;

    Promise.resolve(
      optionsRef.current.onCompleted({
        code,
        phone_number_id: phone,
        waba_id: waba,
        business_id: business,
      }),
    )
      .then(() => {
        setPhaseSafe("idle");
      })
      .catch((err: unknown) => {
        setPhaseSafe("idle");
        optionsRef.current.onError?.({
          kind: "server",
          message: err instanceof Error ? err.message : undefined,
        });
      });
  }, [clearTimer, finishError, setPhaseSafe, stop]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!activeRef.current) return;
      let originHost = "";
      try {
        originHost = new URL(event.origin).hostname;
      } catch {
        return;
      }
      if (
        originHost !== "facebook.com" &&
        !originHost.endsWith(".facebook.com")
      ) {
        return;
      }
      let payload: unknown;
      try {
        payload =
          typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (!payload || typeof payload !== "object") return;
      const message = payload as {
        type?: unknown;
        event?: unknown;
        data?: EmbeddedSessionData;
      };
      if (message.type !== "WA_EMBEDDED_SIGNUP") return;
      const data = message.data ?? {};

      if (message.event === "CANCEL") {
        stop();
        setPhaseSafe("idle");
        optionsRef.current.onCancel?.(
          typeof data.current_step === "string" ? data.current_step : undefined,
        );
        return;
      }
      if (message.event === "ERROR") {
        finishError({
          kind: "flow",
          message:
            typeof data.error_message === "string"
              ? data.error_message
              : undefined,
          code:
            typeof data.error_code === "number" ||
            typeof data.error_code === "string"
              ? data.error_code
              : undefined,
          sessionId:
            typeof data.session_id === "string" ? data.session_id : undefined,
        });
        return;
      }
      if (
        message.event === "FINISH" ||
        message.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
      ) {
        sessionRef.current = data;
        if (codeRef.current) {
          maybeComplete();
        } else {
          clearTimer();
          timerRef.current = setTimeout(() => {
            if (activeRef.current && !codeRef.current) {
              finishError({ kind: "incomplete", message: "missing_code" });
            }
          }, 2_000);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [clearTimer, finishError, maybeComplete, setPhaseSafe, stop]);

  const reset = useCallback(() => {
    stop();
    completedRef.current = false;
    codeRef.current = null;
    sessionRef.current = null;
    setPhaseSafe("idle");
  }, [setPhaseSafe, stop]);

  const start = useCallback(async () => {
    const current = optionsRef.current.config;
    if (!current?.enabled || !current.appId || !current.configId) {
      optionsRef.current.onError?.({ kind: "sdk", message: "missing_config" });
      return;
    }
    if (activeRef.current) return;

    reset();
    activeRef.current = true;
    setPhaseSafe("loading");

    try {
      const FB = await loadFacebookSdk(current.appId, current.graphVersion);
      if (!activeRef.current) return;
      setPhaseSafe("connecting");

      FB.login(
        (response) => {
          if (!activeRef.current) return;
          const code = response?.authResponse?.code;
          if (code) {
            codeRef.current = code;
            maybeComplete();
            return;
          }
          if (sessionRef.current) {
            finishError({ kind: "incomplete", message: "missing_code" });
            return;
          }
          stop();
          setPhaseSafe("idle");
          optionsRef.current.onCancel?.();
        },
        {
          config_id: current.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: { setup: {} },
        },
      );
    } catch (err) {
      // Let a later attempt retry loading the SDK after a transient failure.
      cachedSdkPromise = null;
      cachedSdkKey = "";
      finishError({
        kind: "sdk",
        message: err instanceof Error ? err.message : "sdk_load_failed",
      });
    }
  }, [finishError, maybeComplete, reset, setPhaseSafe, stop]);

  useEffect(() => {
    return () => {
      activeRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  return { phase, start, reset };
}
