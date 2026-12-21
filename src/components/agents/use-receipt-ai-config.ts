'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import type { ConfigAiProvider } from '@/lib/payments/types';
import {
  buildReceiptAiConfigPayload,
  resolveModelOnProviderChange,
  validateReceiptAiDraft,
} from '@/lib/payments-ui/receipt-ai-meta';
import type {
  CapiConfig,
  CapiConfigUpdatePayload,
} from '@/components/payments/types';

export interface ReceiptAiDraft {
  enabled: boolean;
  aiProvider: ConfigAiProvider;
  aiModel: string;
}

function draftFromConfig(config: CapiConfig): ReceiptAiDraft {
  return {
    enabled: config.enabled,
    aiProvider: config.ai_provider,
    aiModel: config.ai_model ?? '',
  };
}

function readApiError(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const error = (data as { error?: unknown }).error;
  if (typeof error !== 'string') return null;
  const trimmed = error.trim();
  return trimmed ? trimmed : null;
}

export function useReceiptAiConfig({
  enabled: canLoad,
  accountId,
}: {
  enabled: boolean;
  accountId: string | null;
}) {
  const t = useTranslations('Agents');
  const loadedAccountIdRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const savingRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [config, setConfig] = useState<CapiConfig | null>(null);
  const [draft, setDraft] = useState<ReceiptAiDraft | null>(null);
  const [apiKeyInput, setApiKeyInputState] = useState('');
  const [clearAiApiKey, setClearAiApiKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const applyConfig = useCallback((next: CapiConfig) => {
    setConfig(next);
    setDraft(draftFromConfig(next));
    setApiKeyInputState('');
    setClearAiApiKey(false);
    setSaveError(null);
    setJustSaved(false);
  }, []);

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
        setLoadError(readApiError(data) ?? t('header.loadFailed'));
        return;
      }
      if (!data || typeof data !== 'object') {
        setLoadError(t('header.loadFailed'));
        return;
      }
      applyConfig(data as CapiConfig);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setLoadError(t('header.networkError'));
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [applyConfig, t]);

  useEffect(() => {
    if (!canLoad || !accountId) return;
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
  }, [accountId, canLoad, fetchConfig]);

  useEffect(() => {
    if (!justSaved) return;
    const timer = setTimeout(() => setJustSaved(false), 4000);
    return () => clearTimeout(timer);
  }, [justSaved]);

  const dirty = useMemo(() => {
    if (!config || !draft) return false;
    return (
      draft.enabled !== config.enabled ||
      draft.aiProvider !== config.ai_provider ||
      draft.aiModel !== (config.ai_model ?? '') ||
      clearAiApiKey ||
      (draft.aiProvider !== 'platform_default' && apiKeyInput.trim() !== '')
    );
  }, [apiKeyInput, clearAiApiKey, config, draft]);

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  const markChanged = useCallback(() => {
    setSaveError(null);
    setJustSaved(false);
  }, []);

  const setEnabled = useCallback(
    (enabled: boolean) => {
      setDraft((prev) => (prev ? { ...prev, enabled } : prev));
      markChanged();
    },
    [markChanged]
  );

  const setProvider = useCallback(
    (aiProvider: ConfigAiProvider) => {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              aiProvider,
              aiModel: resolveModelOnProviderChange(prev.aiModel, aiProvider),
            }
          : prev
      );
      markChanged();
    },
    [markChanged]
  );

  const setModel = useCallback(
    (aiModel: string) => {
      setDraft((prev) => (prev ? { ...prev, aiModel } : prev));
      markChanged();
    },
    [markChanged]
  );

  const setApiKeyInput = useCallback(
    (value: string) => {
      setApiKeyInputState(value);
      if (value.trim() !== '') setClearAiApiKey(false);
      markChanged();
    },
    [markChanged]
  );

  const confirmClearApiKey = useCallback(() => {
    setClearAiApiKey(true);
    setApiKeyInputState('');
    markChanged();
  }, [markChanged]);

  const undoClearApiKey = useCallback(() => {
    setClearAiApiKey(false);
    markChanged();
  }, [markChanged]);

  const discard = useCallback(() => {
    if (!config || saving) return;
    setDraft(draftFromConfig(config));
    setApiKeyInputState('');
    setClearAiApiKey(false);
    setSaveError(null);
    setJustSaved(false);
  }, [config, saving]);

  const save = useCallback(async () => {
    if (!config || !draft || savingRef.current) return;

    const issue = validateReceiptAiDraft(
      {
        ...draft,
        apiKeyInput,
        clearAiApiKey,
      },
      config
    );
    if (issue) {
      const message = t(`errors.${issue}`);
      setSaveError(message);
      toast.error(message);
      return;
    }

    const payload: CapiConfigUpdatePayload = buildReceiptAiConfigPayload({
      ...draft,
      apiKeyInput,
      clearAiApiKey,
    });

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch('/api/payments/capi-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const message = readApiError(data) ?? t('saveCard.saveFailed');
        setSaveError(message);
        toast.error(message);
        return;
      }
      if (!data || typeof data !== 'object') {
        const message = t('saveCard.saveFailed');
        setSaveError(message);
        toast.error(message);
        return;
      }
      applyConfig(data as CapiConfig);
      setJustSaved(true);
      toast.success(t('saveCard.saveSuccess'));
    } catch {
      const message = t('saveCard.networkError');
      setSaveError(message);
      toast.error(message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [apiKeyInput, applyConfig, clearAiApiKey, config, draft, t]);

  return {
    config,
    draft,
    apiKeyInput,
    clearAiApiKey,
    loading,
    loadError,
    saving,
    saveError,
    justSaved,
    dirty,
    retry: fetchConfig,
    setEnabled,
    setProvider,
    setModel,
    setApiKeyInput,
    confirmClearApiKey,
    undoClearApiKey,
    discard,
    save,
  };
}
