'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Info,
  KeyRound,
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
import type { ApprovalMode } from '@/lib/payments/types';
import {
  getMetaConnectionState,
  isValidMetaPixelId,
  metaTestHintKey,
  normalizeMetaPixelId,
  shouldPauseForCredentialRemoval,
} from '@/lib/payments-ui/meta-connection';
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
import { RadioGroup } from '@/components/ui/radio-group';
import { RadioOptionCard } from '@/components/ui/radio-option-card';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/dashboard/skeleton';
import { MetaEmbeddedSignupSlot } from '@/components/payments/meta-embedded-signup-slot';
import type {
  CapiConfig,
  CapiConfigUpdatePayload,
  CapiTestResponse,
} from '@/components/payments/types';

import { SettingsPanelHead } from './settings-panel-head';
import { SettingsChip, StatusDot } from './settings-chip';

const APPROVAL_MODES: readonly ApprovalMode[] = ['manual', 'auto'] as const;

interface Draft {
  datasetId: string;
  testEventCode: string;
  defaultCurrency: string;
  approvalMode: ApprovalMode;
  allowedAliases: string[];
  maxAge: string;
  minConfidence: string;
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

function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          className="border-border/70 bg-card rounded-2xl border p-4"
        >
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-2 h-3 w-72 max-w-full" />
          <Skeleton className="mt-4 h-20 w-full rounded-xl" />
        </div>
      ))}
    </div>
  );
}

function SetupStep({
  step,
  title,
  description,
  status,
  children,
}: {
  step: number;
  title: string;
  description: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  const titleId = `meta-setup-step-${step}`;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="bg-primary-soft text-primary mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums"
        >
          {step}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              id={titleId}
              className="text-foreground text-sm font-semibold"
            >
              {title}
            </h3>
            {status}
          </div>
          <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
            {description}
          </p>
        </div>
      </div>
      <div className="pl-0 sm:pl-9">{children}</div>
    </section>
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
  const [showToken, setShowToken] = useState(false);
  const [clearAccessToken, setClearAccessToken] = useState(false);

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
    setShowToken(false);
    setClearAccessToken(false);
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
    (draft.datasetId !== baseline.datasetId ||
      draft.testEventCode !== baseline.testEventCode ||
      draft.defaultCurrency !== baseline.defaultCurrency ||
      draft.approvalMode !== baseline.approvalMode ||
      draft.allowedAliases.length !== baseline.allowedAliases.length ||
      draft.allowedAliases.some(
        (alias, index) => alias !== baseline.allowedAliases[index]
      ) ||
      draft.maxAge !== baseline.maxAge ||
      draft.minConfidence !== baseline.minConfidence ||
      accessToken.trim() !== '' ||
      clearAccessToken)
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
    setShowToken(false);
    setClearAccessToken(false);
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
    setShowToken(false);
    setTestResult(null);
    setSaveError(null);
    setJustSaved(false);
  };

  const handleUndoClearAccessToken = () => {
    setClearAccessToken(false);
    setSaveError(null);
    setJustSaved(false);
  };

  const handleSave = async () => {
    if (!config || !draft || savingRef.current) return;

    const errors: FieldErrors = {};
    const dataset = normalizeMetaPixelId(draft.datasetId);
    if (dataset && !isValidMetaPixelId(dataset)) {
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

    const payload: CapiConfigUpdatePayload = {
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
    };
    const token = accessToken.trim();
    if (token) payload.access_token = token;
    else if (clearAccessToken) payload.clear_access_token = true;

    // Removing the Pixel ID or access token pauses an active reader
    // instead of failing the save with an "enable requires credentials"
    // error. The backend enforces the same rule for other clients.
    if (
      shouldPauseForCredentialRemoval(config, {
        datasetId: dataset,
        accessToken: token,
        clearAccessToken,
        hasStoredToken: config.hasAccessToken,
      })
    ) {
      payload.enabled = false;
    }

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

  const metaState = getMetaConnectionState(config);
  const metaStatusLabel = metaState.complete
    ? t('card3.statusConfigured')
    : t('card3.statusDisconnected');
  const canTest = Boolean(config.dataset_id && config.hasAccessToken);
  const testDisabled = !canTest || testing || saving || dirty;
  const pixelTypedInvalid =
    draft.datasetId.trim() !== '' && !isValidMetaPixelId(draft.datasetId);
  const pixelInvalid = Boolean(fieldErrors.dataset) || pixelTypedInvalid;
  const pixelHint = pixelInvalid
    ? t('card3.datasetInvalid')
    : t('card3.datasetHint');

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

  const pixelChip = metaState.pixelConfigured ? (
    <SettingsChip variant="ok">
      <StatusDot tone="ok" />
      {t('card3.stepConfigured')}
    </SettingsChip>
  ) : (
    <SettingsChip variant="muted">{t('card3.stepMissing')}</SettingsChip>
  );

  const capiChip = metaState.capiConfigured ? (
    <SettingsChip variant="ok">
      <StatusDot tone="ok" />
      {t('card3.stepConfigured')}
    </SettingsChip>
  ) : (
    <SettingsChip variant="muted">{t('card3.stepMissing')}</SettingsChip>
  );

  const tokenWillPause =
    clearAccessToken && config.enabled && draft.datasetId.trim() !== '';

  return (
    <section className="max-w-3xl pb-2">
      <SettingsPanelHead
        title={t('pageTitle')}
        description={t('pageDescription')}
      />

      <div className="flex flex-col gap-4">
        {/* Meta Pixel + Conversions API setup */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle>{t('card3.title')}</CardTitle>
                <CardDescription className="mt-1">
                  {t('card3.description')}
                </CardDescription>
              </div>
              <SettingsChip variant={metaState.complete ? 'ok' : 'muted'}>
                {metaState.complete ? <StatusDot tone="ok" /> : null}
                {metaStatusLabel}
              </SettingsChip>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-0">
            <SetupStep
              step={1}
              title={t('card3.steps.pixelTitle')}
              description={t('card3.steps.pixelDescription')}
              status={pixelChip}
            >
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
                  aria-invalid={pixelInvalid}
                  aria-describedby="capi-dataset-hint"
                />
                <p
                  id="capi-dataset-hint"
                  className={cn(
                    'text-xs leading-relaxed',
                    pixelInvalid ? 'text-destructive' : 'text-muted-foreground'
                  )}
                >
                  {pixelHint}
                </p>
              </div>
            </SetupStep>

            <Separator className="my-4" />

            <SetupStep
              step={2}
              title={t('card3.steps.capiTitle')}
              description={t('card3.steps.capiDescription')}
              status={capiChip}
            >
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="capi-access-token">
                    {t('card3.tokenLabel')}
                  </Label>
                  {tokenChip}
                </div>
                <div className="relative">
                  <Input
                    id="capi-access-token"
                    name="access_token"
                    type={showToken ? 'text' : 'password'}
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
                    maxLength={2048}
                    disabled={saving}
                    className="pr-10"
                    aria-describedby="capi-token-hint"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((prev) => !prev)}
                    aria-label={
                      showToken
                        ? t('card3.tokenHide')
                        : t('card3.tokenShow')
                    }
                    aria-pressed={showToken}
                    disabled={saving}
                    className="text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-primary/25 absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors focus-visible:ring-3 focus-visible:outline-none disabled:opacity-60"
                  >
                    {showToken ? (
                      <EyeOff aria-hidden className="size-4" />
                    ) : (
                      <Eye aria-hidden className="size-4" />
                    )}
                  </button>
                </div>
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
                      onClick={handleUndoClearAccessToken}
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
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 aria-hidden className="size-3.5" />
                      {t('card3.tokenRemove')}
                    </Button>
                  </div>
                ) : null}
                {tokenWillPause ? (
                  <p className="text-status-warning flex items-start gap-1.5 text-xs leading-relaxed">
                    <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    <span>{t('card3.tokenPausesReader')}</span>
                  </p>
                ) : null}
              </div>
            </SetupStep>

            <Separator className="my-4" />

            <SetupStep
              step={3}
              title={t('card3.steps.verifyTitle')}
              description={t('card3.steps.verifyDescription')}
              status={
                testResult?.ok ? (
                  <SettingsChip variant="ok">
                    <CheckCircle2 aria-hidden />
                    {t('card3.stepVerified')}
                  </SettingsChip>
                ) : undefined
              }
            >
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleTest()}
                    disabled={testDisabled}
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
                          <span className="block">
                            {t(
                              `card3.hints.${metaTestHintKey(testResult.code)}`
                            )}
                          </span>
                          <span className="mt-1 block break-words text-xs opacity-90">
                            {testResult.message}
                          </span>
                          {testResult.code ? (
                            <span className="mt-1 block font-mono text-[11px] opacity-75">
                              {testResult.code}
                            </span>
                          ) : null}
                        </>
                      )}
                    </AlertDescription>
                  </Alert>
                ) : null}

                <details className="group border-border/70 bg-background/25 rounded-lg border">
                  <summary className="text-muted-foreground hover:text-foreground flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:ring-primary/25 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center gap-1.5">
                      <KeyRound aria-hidden className="size-3.5" />
                      {t('card3.advancedTitle')}
                    </span>
                    <ChevronDown
                      aria-hidden
                      className="size-3.5 transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <div className="border-border/60 flex flex-col gap-1.5 border-t px-3 py-3">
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
                      className="text-muted-foreground text-xs leading-relaxed"
                    >
                      {t('card3.testEventHint')}
                    </p>
                  </div>
                </details>
              </div>
            </SetupStep>

            <Separator className="my-4" />

            <MetaEmbeddedSignupSlot />
          </CardContent>
        </Card>

        {/* Approval and anti-fraud rules */}
        <Card>
          <CardHeader>
            <CardTitle>{t('card4.title')}</CardTitle>
            <CardDescription>{t('card4.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p className="border-border/70 bg-card-2/30 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed">
              <Info aria-hidden className="text-brand-cyan mt-0.5 size-3.5 shrink-0" />
              <span>{t('card4.safetyNote')}</span>
            </p>

            <RadioGroup
              value={draft.approvalMode}
              onValueChange={(value) =>
                patchDraft({ approvalMode: value as ApprovalMode })
              }
              disabled={saving}
              aria-label={t('card4.modeGroupLabel')}
              name="approval_mode"
              className="gap-2 sm:grid-cols-2"
            >
              {APPROVAL_MODES.map((mode) => (
                <RadioOptionCard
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
                    'text-xs leading-relaxed',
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
                    'text-xs leading-relaxed',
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
                    'text-xs leading-relaxed',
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
