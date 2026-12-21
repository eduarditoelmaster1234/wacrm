'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  LockKeyhole,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { CURRENCIES } from '@/lib/currency';
import { cn } from '@/lib/utils';
import type { ApprovalMode, ConfigAiProvider } from '@/lib/payments/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/dashboard/skeleton';
import { MetaEmbeddedSignupSlot } from '@/components/payments/meta-embedded-signup-slot';
import type {
  CapiConfig,
  CapiConfigUpdatePayload,
  CapiTestResponse,
} from '@/components/payments/types';

import { SettingsPanelHead } from './settings-panel-head';
import { SettingsChip, StatusDot } from './settings-chip';

const AI_PROVIDERS: readonly ConfigAiProvider[] = [
  'platform_default',
  'gemini',
  'anthropic',
  'openai',
] as const;

// Mirrors DEFAULT_RECEIPT_AI_MODELS in
// src/lib/payments/receipt-ai-config.ts. That module is server-only
// (it imports the encryption helper), so the client keeps its own copy
// of the documented defaults for placeholder + suggestion UI.
const DEFAULT_AI_MODELS: Record<ConfigAiProvider, string | null> = {
  platform_default: null,
  gemini: 'gemini-3.8-flash',
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
};

const APPROVAL_MODES: readonly ApprovalMode[] = ['manual', 'auto'] as const;

interface Draft {
  enabled: boolean;
  datasetId: string;
  testEventCode: string;
  defaultCurrency: string;
  approvalMode: ApprovalMode;
  allowedAliases: string[];
  maxAge: string;
  minConfidence: string;
  aiProvider: ConfigAiProvider;
  aiModel: string;
}

interface FieldErrors {
  dataset?: string;
  maxAge?: string;
  minConfidence?: string;
  currency?: string;
}

type TestResult =
  | {
      ok: true;
      dataset: CapiTestResponse['dataset'];
      testEvent: CapiTestResponse['test_event'];
    }
  | { ok: false; message: string; code: string | null };

function draftFromConfig(config: CapiConfig): Draft {
  return {
    enabled: config.enabled,
    datasetId: config.dataset_id ?? '',
    testEventCode: config.test_event_code ?? '',
    defaultCurrency: (config.default_currency || 'ARS').toUpperCase(),
    approvalMode: config.approval_mode,
    allowedAliases: Array.from(
      new Set(
        (config.allowed_aliases ?? [])
          .map((alias) => alias.trim())
          .filter(Boolean)
      )
    ),
    maxAge: String(config.max_receipt_age_hours),
    minConfidence: String(config.min_confidence_score),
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

function currencyName(code: string, locale: string): string {
  try {
    const display = new Intl.DisplayNames(locale, { type: 'currency' });
    const name = display.of(code);
    if (name && name !== code) return name;
  } catch {
    // Fall back to the code when Intl.DisplayNames is unavailable.
  }
  return code;
}

function buildCurrencyOptions(
  current: string,
  locale: string
): { code: string; label: string }[] {
  const options = new Map<string, string>();
  for (const currency of CURRENCIES) {
    options.set(currency.code, `${currency.code} — ${currency.label}`);
  }
  const withCurrent = [current, 'ARS'].filter(Boolean);
  for (const code of withCurrent) {
    const normalized = code.toUpperCase();
    if (!options.has(normalized)) {
      options.set(
        normalized,
        `${normalized} — ${currencyName(normalized, locale)}`
      );
    }
  }
  return Array.from(options.entries())
    .map(([code, label]) => ({ code, label }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

function formatLocaleDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
      date
    );
  } catch {
    return date.toISOString();
  }
}

function SelectableOption({
  value,
  selected,
  title,
  description,
  disabled,
}: {
  value: string;
  selected: boolean;
  title: string;
  description: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        'flex w-full cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors',
        selected
          ? 'border-primary/55 bg-primary-soft'
          : 'border-border bg-background/25 hover:border-primary/30 hover:bg-card-2/40',
        disabled && 'cursor-not-allowed opacity-60'
      )}
    >
      <RadioGroupItem
        value={value}
        disabled={disabled}
        aria-label={title}
        className="mt-0.5"
      />
      <span className="min-w-0 flex-1">
        <span className="text-foreground block text-sm font-medium">
          {title}
        </span>
        <span className="text-muted-foreground mt-0.5 block text-xs leading-relaxed">
          {description}
        </span>
      </span>
    </label>
  );
}

function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: 4 }, (_, index) => (
        <div
          key={index}
          className="border-border/70 bg-card rounded-2xl border p-4"
        >
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-2 h-3 w-72 max-w-full" />
          <Skeleton className="mt-4 h-24 w-full rounded-xl" />
        </div>
      ))}
    </div>
  );
}

export function PaymentsSettings() {
  const t = useTranslations('Settings.payments');
  const locale = useLocale();
  const { accountId, canEditSettings, profileLoading } = useAuth();

  const loadedAccountIdRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const savingRef = useRef(false);
  const testingRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [config, setConfig] = useState<CapiConfig | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const [accessToken, setAccessToken] = useState('');
  const [clearAccessToken, setClearAccessToken] = useState(false);
  const [aiApiKey, setAiApiKey] = useState('');
  const [clearAiApiKey, setClearAiApiKey] = useState(false);

  const [aliasInput, setAliasInput] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const applyConfig = useCallback((next: CapiConfig) => {
    setConfig(next);
    setDraft(draftFromConfig(next));
    setAccessToken('');
    setClearAccessToken(false);
    setAiApiKey('');
    setClearAiApiKey(false);
    setAliasInput('');
    setAliasError(null);
    setFieldErrors({});
    setSaveError(null);
    setTestResult(null);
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
        setLoadError(readApiError(data) ?? t('loadFailed'));
        return;
      }
      if (!data || typeof data !== 'object') {
        setLoadError(t('loadFailed'));
        return;
      }
      applyConfig(data as CapiConfig);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setLoadError(t('networkError'));
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [applyConfig, t]);

  useEffect(() => {
    if (profileLoading || !canEditSettings || !accountId) return;
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
  }, [accountId, canEditSettings, fetchConfig, profileLoading]);

  useEffect(() => {
    if (!justSaved) return;
    const timer = setTimeout(() => setJustSaved(false), 4000);
    return () => clearTimeout(timer);
  }, [justSaved]);

  const baseline = useMemo(
    () => (config ? draftFromConfig(config) : null),
    [config]
  );

  const dirty = Boolean(
    draft &&
    baseline &&
    (draft.enabled !== baseline.enabled ||
      draft.datasetId !== baseline.datasetId ||
      draft.testEventCode !== baseline.testEventCode ||
      draft.defaultCurrency !== baseline.defaultCurrency ||
      draft.approvalMode !== baseline.approvalMode ||
      draft.allowedAliases.length !== baseline.allowedAliases.length ||
      draft.allowedAliases.some(
        (alias, index) => alias !== baseline.allowedAliases[index]
      ) ||
      draft.maxAge !== baseline.maxAge ||
      draft.minConfidence !== baseline.minConfidence ||
      draft.aiProvider !== baseline.aiProvider ||
      draft.aiModel !== baseline.aiModel ||
      accessToken.trim() !== '' ||
      aiApiKey.trim() !== '' ||
      clearAccessToken ||
      clearAiApiKey)
  );

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  const patchDraft = useCallback((patch: Partial<Draft>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setSaveError(null);
    setJustSaved(false);
  }, []);

  const clearFieldError = useCallback((key: keyof FieldErrors) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      return { ...prev, [key]: undefined };
    });
  }, []);

  const currencyOptions = useMemo(
    () =>
      buildCurrencyOptions(
        draft?.defaultCurrency ?? config?.default_currency ?? 'ARS',
        locale
      ),
    [config?.default_currency, draft?.defaultCurrency, locale]
  );

  const handleProviderChange = (next: ConfigAiProvider) => {
    if (!draft) return;
    const currentModel = draft.aiModel.trim();
    const isKnownDefault = Object.values(DEFAULT_AI_MODELS).some(
      (model) => model && model === currentModel
    );
    patchDraft({
      aiProvider: next,
      aiModel:
        !currentModel || isKnownDefault
          ? (DEFAULT_AI_MODELS[next] ?? '')
          : draft.aiModel,
    });
  };

  const suggestions = useMemo(() => {
    if (!draft) return [];
    const model = DEFAULT_AI_MODELS[draft.aiProvider];
    return model ? [model] : [];
  }, [draft]);

  const handleAddAlias = () => {
    if (!draft || saving) return;
    const value = aliasInput.trim();
    if (!value) return;
    if (
      draft.allowedAliases.some(
        (alias) => alias.toLowerCase() === value.toLowerCase()
      )
    ) {
      setAliasError(t('card4.aliases.duplicate'));
      return;
    }
    if (draft.allowedAliases.length >= 200) {
      setAliasError(t('card4.aliases.maxReached'));
      return;
    }
    patchDraft({ allowedAliases: [...draft.allowedAliases, value] });
    setAliasInput('');
    setAliasError(null);
  };

  const handleRemoveAlias = (value: string) => {
    if (!draft || saving) return;
    patchDraft({
      allowedAliases: draft.allowedAliases.filter((alias) => alias !== value),
    });
    setAliasError(null);
  };

  const handleDiscard = () => {
    if (!config || saving) return;
    setDraft(draftFromConfig(config));
    setAccessToken('');
    setClearAccessToken(false);
    setAiApiKey('');
    setClearAiApiKey(false);
    setAliasInput('');
    setAliasError(null);
    setFieldErrors({});
    setSaveError(null);
    setJustSaved(false);
  };

  const handleAccessTokenChange = (value: string) => {
    setAccessToken(value);
    if (clearAccessToken) setClearAccessToken(false);
    setTestResult(null);
    setSaveError(null);
    setJustSaved(false);
  };

  const handleClearAccessToken = () => {
    setClearAccessToken(true);
    setAccessToken('');
    setTestResult(null);
    setSaveError(null);
    setJustSaved(false);
  };

  const handleAiApiKeyChange = (value: string) => {
    setAiApiKey(value);
    if (clearAiApiKey) setClearAiApiKey(false);
    setSaveError(null);
    setJustSaved(false);
  };

  const handleClearAiApiKey = () => {
    setClearAiApiKey(true);
    setAiApiKey('');
    setSaveError(null);
    setJustSaved(false);
  };

  const handleSave = async () => {
    if (!config || !draft || savingRef.current) return;

    const errors: FieldErrors = {};
    const dataset = draft.datasetId.trim();
    if (dataset && !/^\d{1,32}$/.test(dataset)) {
      errors.dataset = t('card3.datasetInvalid');
    }
    const age = Number(draft.maxAge);
    if (
      !draft.maxAge.trim() ||
      !Number.isInteger(age) ||
      age < 1 ||
      age > 720
    ) {
      errors.maxAge = t('card4.fields.maxAgeInvalid');
    }
    const confidence = Number(draft.minConfidence);
    if (
      !draft.minConfidence.trim() ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1
    ) {
      errors.minConfidence = t('card4.fields.minConfidenceInvalid');
    }
    if (!/^[A-Z]{3}$/.test(draft.defaultCurrency.trim().toUpperCase())) {
      errors.currency = t('card4.fields.currencyInvalid');
    }
    if (Object.values(errors).some(Boolean)) {
      setFieldErrors(errors);
      toast.error(t('saveBar.validationFailed'));
      return;
    }
    setFieldErrors({});

    const tokenWillExist =
      accessToken.trim() !== '' || (config.hasAccessToken && !clearAccessToken);
    if (draft.enabled && (!dataset || !tokenWillExist)) {
      const message = t('card3.enableRequiresCredentials');
      setSaveError(message);
      toast.error(message);
      return;
    }

    const payload: CapiConfigUpdatePayload = {
      enabled: draft.enabled,
      dataset_id: dataset || null,
      test_event_code: draft.testEventCode.trim() || null,
      default_currency: draft.defaultCurrency.trim().toUpperCase(),
      approval_mode: draft.approvalMode,
      allowed_aliases: Array.from(
        new Set(
          draft.allowedAliases.map((alias) => alias.trim()).filter(Boolean)
        )
      ),
      max_receipt_age_hours: age,
      min_confidence_score: confidence,
      ai_provider: draft.aiProvider,
      ai_model: draft.aiModel.trim() || null,
    };
    const token = accessToken.trim();
    if (token) payload.access_token = token;
    else if (clearAccessToken) payload.clear_access_token = true;
    const aiKey = aiApiKey.trim();
    if (aiKey) payload.ai_api_key = aiKey;
    else if (clearAiApiKey) payload.clear_ai_api_key = true;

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
        const message = readApiError(data) ?? t('saveBar.saveFailed');
        setSaveError(message);
        toast.error(message);
        return;
      }
      if (!data || typeof data !== 'object') {
        const message = t('saveBar.saveFailed');
        setSaveError(message);
        toast.error(message);
        return;
      }
      applyConfig(data as CapiConfig);
      setJustSaved(true);
      toast.success(t('saveBar.saveSuccess'));
    } catch {
      const message = t('saveBar.saveNetworkError');
      setSaveError(message);
      toast.error(message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!config || testingRef.current) return;
    testingRef.current = true;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/payments/capi-config/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data: unknown = await res.json().catch(() => null);
      if (
        res.ok &&
        data &&
        typeof data === 'object' &&
        (data as CapiTestResponse).ok
      ) {
        const typed = data as CapiTestResponse;
        setTestResult({
          ok: true,
          dataset: typed.dataset ?? null,
          testEvent: typed.test_event ?? null,
        });
        toast.success(t('card3.testSuccessTitle'));
      } else {
        const code =
          data &&
          typeof data === 'object' &&
          typeof (data as { code?: unknown }).code === 'string'
            ? (data as { code: string }).code
            : null;
        const message = readApiError(data) ?? t('card3.testFailedTitle');
        setTestResult({ ok: false, message, code });
        toast.error(message);
      }
    } catch {
      const message = t('card3.testNetworkError');
      setTestResult({ ok: false, message, code: null });
      toast.error(message);
    } finally {
      testingRef.current = false;
      setTesting(false);
    }
  };

  if (profileLoading) {
    return (
      <section className="max-w-3xl">
        <SettingsPanelHead
          title={t('pageTitle')}
          description={t('pageDescription')}
        />
        <SettingsSkeleton />
      </section>
    );
  }

  if (!canEditSettings) {
    return (
      <section className="max-w-3xl">
        <SettingsPanelHead
          title={t('pageTitle')}
          description={t('pageDescription')}
        />
        <Card>
          <CardContent className="flex items-start gap-3 p-5">
            <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
              <LockKeyhole aria-hidden className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-foreground text-sm font-semibold">
                {t('restrictedTitle')}
              </h2>
              <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
                {t('restrictedDescription')}
              </p>
            </div>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (loading) {
    return (
      <section className="max-w-3xl">
        <SettingsPanelHead
          title={t('pageTitle')}
          description={t('pageDescription')}
        />
        <SettingsSkeleton />
      </section>
    );
  }

  if (loadError || !config || !draft) {
    return (
      <section className="max-w-3xl">
        <SettingsPanelHead
          title={t('pageTitle')}
          description={t('pageDescription')}
        />
        <Alert
          variant="destructive"
          className="border-destructive/30 bg-destructive/5"
        >
          <AlertTitle>{t('loadFailed')}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{loadError ?? t('loadFailed')}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fetchConfig()}
            >
              {t('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const usagePct =
    config.monthly_receipt_limit > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              (config.receipts_used_this_month / config.monthly_receipt_limit) *
                100
            )
          )
        )
      : 0;
  const usageTone =
    usagePct >= 100
      ? 'bg-destructive'
      : usagePct >= 80
        ? 'bg-status-warning'
        : 'bg-primary';
  const resetDate = formatLocaleDate(config.quota_reset_at, locale);

  const metaConfigured = Boolean(config.dataset_id && config.hasAccessToken);
  const metaStatusLabel = !metaConfigured
    ? t('card3.statusDisconnected')
    : config.enabled
      ? t('card3.statusActive')
      : t('card3.statusPaused');
  const canTest = Boolean(config.dataset_id && config.hasAccessToken);

  const providerPlaceholder =
    draft.aiProvider === 'platform_default'
      ? t('card2.modelPlaceholderPlatform')
      : t('card2.modelPlaceholder', {
          model: DEFAULT_AI_MODELS[draft.aiProvider] ?? '',
        });

  const tokenChip = clearAccessToken ? (
    <SettingsChip variant="warn">{t('card3.tokenWillClear')}</SettingsChip>
  ) : config.hasAccessToken ? (
    <SettingsChip variant="ok">
      <StatusDot tone="ok" />
      {t('card3.tokenConfigured')}
    </SettingsChip>
  ) : (
    <SettingsChip variant="muted">{t('card3.tokenNotConfigured')}</SettingsChip>
  );

  const aiKeyChip = clearAiApiKey ? (
    <SettingsChip variant="warn">{t('card2.byokWillClear')}</SettingsChip>
  ) : config.hasAiApiKey ? (
    <SettingsChip variant="ok">
      <StatusDot tone="ok" />
      {t('card2.byokConfigured')}
    </SettingsChip>
  ) : (
    <SettingsChip variant="muted">{t('card2.byokNotConfigured')}</SettingsChip>
  );

  return (
    <section className="max-w-3xl pb-2">
      <SettingsPanelHead
        title={t('pageTitle')}
        description={t('pageDescription')}
      />

      <div className="flex flex-col gap-4">
        {/* Card 1 — activation and usage */}
        <Card>
          <CardHeader>
            <CardTitle>{t('card1.title')}</CardTitle>
            <CardDescription>{t('card1.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="border-border/70 bg-background/25 flex items-center justify-between gap-4 rounded-xl border px-3.5 py-3">
              <div className="min-w-0">
                <Label
                  htmlFor="payments-enabled"
                  className="text-foreground text-sm"
                >
                  {t('card1.enabledLabel')}
                </Label>
                <p className="text-muted-foreground mt-1 text-xs">
                  {t('card1.enabledHint')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 text-xs font-medium',
                    draft.enabled ? 'text-status-good' : 'text-muted-foreground'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      draft.enabled ? 'bg-status-good' : 'bg-status-disabled'
                    )}
                  />
                  {draft.enabled
                    ? t('card1.statusActive')
                    : t('card1.statusPaused')}
                </span>
                <Switch
                  id="payments-enabled"
                  checked={draft.enabled}
                  onCheckedChange={(checked) =>
                    patchDraft({ enabled: checked })
                  }
                  disabled={saving}
                  aria-label={t('card1.enabledLabel')}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-foreground font-medium">
                  {t('card1.usageTitle')}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {config.receipts_used_this_month} /{' '}
                  {config.monthly_receipt_limit}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={t('card1.progressLabel')}
                aria-valuemin={0}
                aria-valuemax={Math.max(config.monthly_receipt_limit, 1)}
                aria-valuenow={config.receipts_used_this_month}
                aria-valuetext={t('card1.usageCount', {
                  used: config.receipts_used_this_month,
                  limit: config.monthly_receipt_limit,
                })}
                className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
              >
                <div
                  className={cn('h-full rounded-full', usageTone)}
                  style={{ width: `${usagePct}%` }}
                />
              </div>
              <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="tabular-nums">
                  {t('card1.usageCount', {
                    used: config.receipts_used_this_month,
                    limit: config.monthly_receipt_limit,
                  })}
                </span>
                <span className="tabular-nums">{usagePct}%</span>
              </div>
              {resetDate ? (
                <p className="text-muted-foreground text-xs">
                  {t('card1.usageReset', { date: resetDate })}
                </p>
              ) : null}
            </div>

            <div className="border-border/60 bg-card-2/30 text-muted-foreground flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs leading-relaxed">
              <Info
                aria-hidden
                className="text-brand-cyan mt-0.5 size-3.5 shrink-0"
              />
              <p>
                <span className="text-foreground font-medium">
                  {t('card1.byokTitle')}.
                </span>{' '}
                {t('card1.byokDescription')}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Card 2 — AI reader */}
        <Card>
          <CardHeader>
            <CardTitle>{t('card2.title')}</CardTitle>
            <CardDescription>{t('card2.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <RadioGroup
              value={draft.aiProvider}
              onValueChange={(value) =>
                handleProviderChange(value as ConfigAiProvider)
              }
              disabled={saving}
              aria-label={t('card2.providerGroupLabel')}
              name="ai_provider"
              className="gap-2"
            >
              {AI_PROVIDERS.map((provider) => (
                <SelectableOption
                  key={provider}
                  value={provider}
                  selected={draft.aiProvider === provider}
                  title={t(`card2.providers.${provider}.name`)}
                  description={t(`card2.providers.${provider}.description`)}
                  disabled={saving}
                />
              ))}
            </RadioGroup>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="receipt-ai-model">{t('card2.modelLabel')}</Label>
              <Input
                id="receipt-ai-model"
                name="ai_model"
                value={draft.aiModel}
                onChange={(e) => patchDraft({ aiModel: e.target.value })}
                placeholder={providerPlaceholder}
                maxLength={200}
                autoComplete="off"
                spellCheck={false}
                disabled={saving}
                aria-describedby="receipt-ai-model-hint"
              />
              <p
                id="receipt-ai-model-hint"
                className="text-muted-foreground text-xs"
              >
                {draft.aiProvider === 'platform_default'
                  ? t('card2.modelHintPlatform')
                  : t('card2.modelHint')}
              </p>
              {suggestions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-muted-foreground text-[11px]">
                    {t('card2.suggestionsLabel')}:
                  </span>
                  {suggestions.map((model) => {
                    const active = draft.aiModel.trim() === model;
                    return (
                      <button
                        key={model}
                        type="button"
                        onClick={() => patchDraft({ aiModel: model })}
                        aria-pressed={active}
                        disabled={saving}
                        className={cn(
                          'focus-visible:ring-primary/25 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none disabled:opacity-60',
                          active
                            ? 'border-primary/40 bg-primary/12 text-primary'
                            : 'border-border bg-card/50 text-muted-foreground hover:border-primary/30 hover:text-foreground'
                        )}
                      >
                        {model}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className="border-border/70 bg-background/25 flex flex-col gap-2 rounded-xl border p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="receipt-ai-api-key">
                  {t('card2.byokLabel')}
                </Label>
                {aiKeyChip}
              </div>
              <Input
                id="receipt-ai-api-key"
                name="ai_api_key"
                type="password"
                value={aiApiKey}
                onChange={(e) => handleAiApiKeyChange(e.target.value)}
                placeholder={
                  config.hasAiApiKey && !clearAiApiKey
                    ? t('card2.byokReplacePlaceholder')
                    : t('card2.byokPlaceholder')
                }
                autoComplete="new-password"
                spellCheck={false}
                disabled={saving}
                aria-describedby="receipt-ai-key-hint"
              />
              <p
                id="receipt-ai-key-hint"
                className="text-muted-foreground text-xs leading-relaxed"
              >
                {t('card2.byokHint')} {t('card2.byokQuotaHint')}
              </p>
              {aiApiKey.trim() && config.hasAiApiKey && !clearAiApiKey ? (
                <p className="text-status-warning text-xs">
                  {t('card2.byokWillReplace')}
                </p>
              ) : null}
              {clearAiApiKey ? (
                <div className="border-status-warning/30 bg-status-warning/10 text-status-warning flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
                  <span>{t('card2.byokWillClear')}</span>
                  <button
                    type="button"
                    onClick={() => setClearAiApiKey(false)}
                    disabled={saving}
                    className="hover:bg-status-warning/15 focus-visible:ring-status-warning inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
                  >
                    <RotateCcw aria-hidden className="size-3" />
                    {t('card2.byokUndoRemove')}
                  </button>
                </div>
              ) : config.hasAiApiKey && !aiApiKey.trim() ? (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleClearAiApiKey}
                    disabled={saving}
                  >
                    <Trash2 aria-hidden className="size-3.5" />
                    {t('card2.byokRemove')}
                  </Button>
                </div>
              ) : null}
            </div>
          </CardContent>
        </Card>

        {/* Card 3 — Meta connection */}
        <Card>
          <CardHeader>
            <CardTitle>{t('card3.title')}</CardTitle>
            <CardDescription>{t('card3.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className="flex flex-col gap-4">
              <div className="border-border/70 bg-background/25 rounded-xl border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-foreground text-sm font-medium">
                      {t('card3.connectionTitle')}
                    </p>
                    <p className="text-muted-foreground mt-1 max-w-prose text-xs leading-relaxed">
                      {t('card3.connectionDescription')}
                    </p>
                  </div>
                  <SettingsChip
                    variant={
                      !metaConfigured ? 'muted' : config.enabled ? 'ok' : 'warn'
                    }
                  >
                    {metaConfigured ? <StatusDot tone="ok" /> : null}
                    {metaStatusLabel}
                  </SettingsChip>
                </div>
                <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                  <div className="border-border/60 bg-card/50 rounded-lg border px-3 py-2">
                    <dt className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
                      {t('card3.datasetLabel')}
                    </dt>
                    <dd className="text-foreground mt-0.5 truncate font-mono text-xs">
                      {config.dataset_id ?? t('card3.statusDisconnected')}
                    </dd>
                  </div>
                  <div className="border-border/60 bg-card/50 rounded-lg border px-3 py-2">
                    <dt className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
                      {t('card3.tokenLabel')}
                    </dt>
                    <dd className="text-foreground mt-0.5 text-xs">
                      {config.hasAccessToken
                        ? t('card3.tokenConfigured')
                        : t('card3.tokenNotConfigured')}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="capi-dataset-id">
                    {t('card3.datasetLabel')}
                  </Label>
                  <Input
                    id="capi-dataset-id"
                    name="dataset_id"
                    inputMode="numeric"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={32}
                    value={draft.datasetId}
                    onChange={(e) => {
                      patchDraft({ datasetId: e.target.value });
                      clearFieldError('dataset');
                      setTestResult(null);
                    }}
                    placeholder={t('card3.datasetPlaceholder')}
                    disabled={saving}
                    aria-invalid={Boolean(fieldErrors.dataset)}
                    aria-describedby="capi-dataset-hint"
                  />
                  <p
                    id="capi-dataset-hint"
                    className={cn(
                      'text-xs',
                      fieldErrors.dataset
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                    )}
                  >
                    {fieldErrors.dataset ?? t('card3.datasetHint')}
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="capi-test-event-code">
                    {t('card3.testEventLabel')}
                  </Label>
                  <Input
                    id="capi-test-event-code"
                    name="test_event_code"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={128}
                    value={draft.testEventCode}
                    onChange={(e) =>
                      patchDraft({ testEventCode: e.target.value })
                    }
                    placeholder={t('card3.testEventPlaceholder')}
                    disabled={saving}
                    aria-describedby="capi-test-event-hint"
                  />
                  <p
                    id="capi-test-event-hint"
                    className="text-muted-foreground text-xs"
                  >
                    {t('card3.testEventHint')}
                  </p>
                </div>
              </div>

              <div className="border-border/70 bg-background/25 flex flex-col gap-2 rounded-xl border p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="capi-access-token">
                    {t('card3.tokenLabel')}
                  </Label>
                  {tokenChip}
                </div>
                <Input
                  id="capi-access-token"
                  name="access_token"
                  type="password"
                  value={accessToken}
                  onChange={(e) => handleAccessTokenChange(e.target.value)}
                  placeholder={
                    clearAccessToken
                      ? t('card3.tokenWillClear')
                      : config.hasAccessToken
                        ? t('card3.tokenReplacePlaceholder')
                        : t('card3.tokenPlaceholder')
                  }
                  autoComplete="new-password"
                  spellCheck={false}
                  disabled={saving}
                  aria-describedby="capi-token-hint"
                />
                <p
                  id="capi-token-hint"
                  className="text-muted-foreground text-xs leading-relaxed"
                >
                  {t('card3.tokenHint')}
                </p>
                {accessToken.trim() &&
                config.hasAccessToken &&
                !clearAccessToken ? (
                  <p className="text-status-warning text-xs">
                    {t('card3.tokenWillReplace')}
                  </p>
                ) : null}
                {clearAccessToken ? (
                  <div className="border-status-warning/30 bg-status-warning/10 text-status-warning flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
                    <span>{t('card3.tokenWillClear')}</span>
                    <button
                      type="button"
                      onClick={() => setClearAccessToken(false)}
                      disabled={saving}
                      className="hover:bg-status-warning/15 focus-visible:ring-status-warning inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
                    >
                      <RotateCcw aria-hidden className="size-3" />
                      {t('card3.tokenUndoRemove')}
                    </button>
                  </div>
                ) : config.hasAccessToken && !accessToken.trim() ? (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleClearAccessToken}
                      disabled={saving}
                    >
                      <Trash2 aria-hidden className="size-3.5" />
                      {t('card3.tokenRemove')}
                    </Button>
                  </div>
                ) : null}
              </div>

              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleTest()}
                    disabled={!canTest || testing || saving}
                    aria-busy={testing}
                  >
                    {testing ? (
                      <Loader2 aria-hidden className="size-4 animate-spin" />
                    ) : (
                      <RefreshCw aria-hidden className="size-4" />
                    )}
                    {testing ? t('card3.testing') : t('card3.testButton')}
                  </Button>
                  {!canTest ? (
                    <span className="text-muted-foreground text-xs">
                      {t('card3.testNeedsSavedCredentials')}
                    </span>
                  ) : dirty ? (
                    <span className="text-muted-foreground text-xs">
                      {t('card3.testSavedHint')}
                    </span>
                  ) : null}
                </div>

                {testResult ? (
                  <Alert
                    role={testResult.ok ? 'status' : 'alert'}
                    className={cn(
                      testResult.ok
                        ? 'border-status-good/35 bg-status-good/10 text-status-good'
                        : 'border-destructive/30 bg-destructive/10 text-destructive'
                    )}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 aria-hidden className="size-4" />
                    ) : (
                      <AlertTriangle aria-hidden className="size-4" />
                    )}
                    <AlertTitle>
                      {testResult.ok
                        ? t('card3.testSuccessTitle')
                        : t('card3.testFailedTitle')}
                    </AlertTitle>
                    <AlertDescription
                      className={cn(
                        testResult.ok
                          ? 'text-status-good/90'
                          : 'text-destructive/90'
                      )}
                    >
                      {testResult.ok ? (
                        <>
                          <span>
                            {testResult.dataset?.name
                              ? t('card3.testSuccessDescriptionNamed', {
                                  name: testResult.dataset.name,
                                  dataset: testResult.dataset.id ?? '—',
                                })
                              : t('card3.testSuccessDescription', {
                                  dataset: testResult.dataset?.id ?? '—',
                                })}
                          </span>
                          {testResult.testEvent?.sent ? (
                            <span className="mt-1 block">
                              {t('card3.testEventSent', {
                                code:
                                  testResult.testEvent.test_event_code ?? '—',
                              })}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <span className="break-words">
                            {testResult.message}
                          </span>
                          {testResult.code ? (
                            <span className="mt-1 block font-mono text-[11px] opacity-80">
                              {testResult.code}
                            </span>
                          ) : null}
                        </>
                      )}
                    </AlertDescription>
                  </Alert>
                ) : null}
              </div>
            </div>

            <MetaEmbeddedSignupSlot />
          </CardContent>
        </Card>

        {/* Card 4 — approval and anti-fraud */}
        <Card>
          <CardHeader>
            <CardTitle>{t('card4.title')}</CardTitle>
            <CardDescription>{t('card4.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <RadioGroup
              value={draft.approvalMode}
              onValueChange={(value) =>
                patchDraft({ approvalMode: value as ApprovalMode })
              }
              disabled={saving}
              aria-label={t('card4.modeGroupLabel')}
              name="approval_mode"
              className="gap-2"
            >
              {APPROVAL_MODES.map((mode) => (
                <SelectableOption
                  key={mode}
                  value={mode}
                  selected={draft.approvalMode === mode}
                  title={t(`card4.modes.${mode}.name`)}
                  description={t(`card4.modes.${mode}.description`)}
                  disabled={saving}
                />
              ))}
            </RadioGroup>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="capi-default-currency">
                  {t('card4.fields.currency')}
                </Label>
                <select
                  id="capi-default-currency"
                  name="default_currency"
                  value={draft.defaultCurrency}
                  onChange={(e) => {
                    patchDraft({ defaultCurrency: e.target.value });
                    clearFieldError('currency');
                  }}
                  disabled={saving}
                  aria-invalid={Boolean(fieldErrors.currency)}
                  aria-describedby="capi-currency-hint"
                  className="border-input bg-card/50 text-foreground hover:border-primary/40 focus-visible:border-primary focus-visible:ring-primary/20 h-9 w-full rounded-lg border px-2.5 text-sm transition-[border-color,box-shadow] outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {currencyOptions.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <p
                  id="capi-currency-hint"
                  className={cn(
                    'text-xs',
                    fieldErrors.currency
                      ? 'text-destructive'
                      : 'text-muted-foreground'
                  )}
                >
                  {fieldErrors.currency ?? t('card4.fields.currencyHint')}
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="capi-max-age">{t('card4.fields.maxAge')}</Label>
                <div className="relative">
                  <Input
                    id="capi-max-age"
                    name="max_receipt_age_hours"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={720}
                    step={1}
                    value={draft.maxAge}
                    onChange={(e) => {
                      patchDraft({ maxAge: e.target.value });
                      clearFieldError('maxAge');
                    }}
                    disabled={saving}
                    aria-invalid={Boolean(fieldErrors.maxAge)}
                    aria-describedby="capi-max-age-hint"
                    className="pr-14 tabular-nums"
                  />
                  <span className="text-muted-foreground pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs">
                    {t('card4.fields.maxAgeSuffix')}
                  </span>
                </div>
                <p
                  id="capi-max-age-hint"
                  className={cn(
                    'text-xs',
                    fieldErrors.maxAge
                      ? 'text-destructive'
                      : 'text-muted-foreground'
                  )}
                >
                  {fieldErrors.maxAge ?? t('card4.fields.maxAgeHint')}
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="capi-min-confidence">
                  {t('card4.fields.minConfidence')}
                </Label>
                <Input
                  id="capi-min-confidence"
                  name="min_confidence_score"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.minConfidence}
                  onChange={(e) => {
                    patchDraft({ minConfidence: e.target.value });
                    clearFieldError('minConfidence');
                  }}
                  disabled={saving}
                  aria-invalid={Boolean(fieldErrors.minConfidence)}
                  aria-describedby="capi-min-confidence-hint"
                  className="tabular-nums"
                />
                <p
                  id="capi-min-confidence-hint"
                  className={cn(
                    'text-xs',
                    fieldErrors.minConfidence
                      ? 'text-destructive'
                      : 'text-muted-foreground'
                  )}
                >
                  {fieldErrors.minConfidence ??
                    t('card4.fields.minConfidenceHint')}
                </p>
              </div>
            </div>

            <div className="border-border/70 bg-background/25 flex flex-col gap-2 rounded-xl border p-3.5">
              <div>
                <Label htmlFor="capi-alias-input">
                  {t('card4.aliases.label')}
                </Label>
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                  {t('card4.aliases.description')}
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="capi-alias-input"
                  name="alias"
                  value={aliasInput}
                  onChange={(e) => {
                    setAliasInput(e.target.value);
                    if (aliasError) setAliasError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddAlias();
                    }
                  }}
                  placeholder={t('card4.aliases.placeholder')}
                  maxLength={200}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={saving || draft.allowedAliases.length >= 200}
                  aria-invalid={Boolean(aliasError)}
                  aria-describedby={aliasError ? 'capi-alias-error' : undefined}
                  className="sm:flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleAddAlias}
                  disabled={
                    saving ||
                    !aliasInput.trim() ||
                    draft.allowedAliases.length >= 200
                  }
                >
                  <Plus aria-hidden className="size-4" />
                  {t('card4.aliases.add')}
                </Button>
              </div>
              {aliasError ? (
                <p
                  id="capi-alias-error"
                  role="alert"
                  className="text-destructive text-xs"
                >
                  {aliasError}
                </p>
              ) : null}
              {draft.allowedAliases.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  {t('card4.aliases.empty')}
                </p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {draft.allowedAliases.map((alias) => (
                    <li
                      key={alias}
                      className="border-border bg-card-2/60 text-foreground inline-flex max-w-full items-center gap-1 rounded-full border py-1 pr-1 pl-2.5 text-xs"
                    >
                      <span className="break-all">{alias}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveAlias(alias)}
                        disabled={saving}
                        aria-label={t('card4.aliases.remove', {
                          value: alias,
                        })}
                        className="text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-primary/30 flex size-5 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
                      >
                        <X aria-hidden className="size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Sticky save bar */}
        <div className="border-border/60 bg-background/95 sticky bottom-0 z-10 mt-1 border-t pt-3 pb-1 backdrop-blur">
          <div className="border-border bg-card/95 flex flex-col gap-2 rounded-xl border p-3 shadow-[0_18px_40px_-30px_rgb(0_0_0/0.55)] sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1" aria-live="polite">
              <div className="flex items-center gap-2 text-sm">
                {dirty ? (
                  <>
                    <span
                      aria-hidden
                      className="bg-status-warning size-2 shrink-0 rounded-full"
                    />
                    <span className="text-foreground font-medium">
                      {t('saveBar.unsaved')}
                    </span>
                  </>
                ) : justSaved ? (
                  <>
                    <CheckCircle2
                      aria-hidden
                      className="text-status-good size-4 shrink-0"
                    />
                    <span className="text-status-good font-medium">
                      {t('saveBar.justSaved')}
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2
                      aria-hidden
                      className="text-muted-foreground size-4 shrink-0"
                    />
                    <span className="text-muted-foreground">
                      {t('saveBar.saved')}
                    </span>
                  </>
                )}
              </div>
              {saveError ? (
                <p
                  role="alert"
                  className="text-destructive mt-1.5 text-xs break-words"
                >
                  {saveError}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2">
              {dirty ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleDiscard}
                  disabled={saving}
                >
                  {t('saveBar.discard')}
                </Button>
              ) : null}
              <Button
                type="button"
                onClick={() => void handleSave()}
                disabled={!dirty || saving}
                aria-busy={saving}
              >
                {saving ? (
                  <Loader2 aria-hidden className="size-4 animate-spin" />
                ) : (
                  <Save aria-hidden className="size-4" />
                )}
                {saving ? t('saveBar.saving') : t('saveBar.save')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
