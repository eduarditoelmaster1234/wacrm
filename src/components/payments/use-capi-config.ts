'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/hooks/use-auth';
import {
  classifyPaymentsHttpFailure,
  networkPaymentsFailure,
  readPaymentsApiError,
  unexpectedPaymentsFailure,
  type PaymentsApiFailure,
} from '@/lib/payments-ui/api-error';
import type {
  CapiConfig,
  CapiConfigUpdatePayload,
} from './types';

export type CapiConfigUpdateResult =
  | { ok: true; config: CapiConfig }
  | { ok: false; error: string | null };

/**
 * Single source of truth for the receipts configuration screen.
 * Fetches /api/payments/capi-config once per account and shares the
 * returned config between the automatic-processing panel and the
 * approval/security block so both never keep divergent copies.
 */
export function useCapiConfig() {
  const { accountId, canEditSettings, profileLoading } = useAuth();
  const loadedAccountIdRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const savingRef = useRef(false);

  const [config, setConfig] = useState<CapiConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<PaymentsApiFailure | null>(null);
  const [saving, setSaving] = useState(false);

  const fetchConfig = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/payments/capi-config', {
        cache: 'no-store',
      });
      const data: unknown = await res.json().catch(() => null);
      if (seq !== requestSeqRef.current) return;
      if (!res.ok) {
        setLoadError(classifyPaymentsHttpFailure(res.status, data));
        return;
      }
      if (!data || typeof data !== 'object') {
        setLoadError(unexpectedPaymentsFailure());
        return;
      }
      setConfig(data as CapiConfig);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setLoadError(networkPaymentsFailure());
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (profileLoading || !canEditSettings || !accountId) return;
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    setConfig(null);
    void fetchConfig();
  }, [accountId, canEditSettings, fetchConfig, profileLoading]);

  const update = useCallback(
    async (patch: CapiConfigUpdatePayload): Promise<CapiConfigUpdateResult> => {
      if (savingRef.current) return { ok: false, error: null };
      savingRef.current = true;
      setSaving(true);
      try {
        const res = await fetch('/api/payments/capi-config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: readPaymentsApiError(data).error };
        }
        if (!data || typeof data !== 'object') {
          return { ok: false, error: null };
        }
        const next = data as CapiConfig;
        setConfig(next);
        return { ok: true, config: next };
      } catch {
        return { ok: false, error: null };
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    []
  );

  return {
    accountId,
    canEditSettings,
    profileLoading,
    config,
    loading,
    loadError,
    saving,
    retry: fetchConfig,
    update,
  };
}
