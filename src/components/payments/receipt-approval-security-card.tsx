'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Info, Loader2, Plus, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup } from '@/components/ui/radio-group';
import { RadioOptionCard } from '@/components/ui/radio-option-card';
import { CURRENCIES } from '@/lib/currency';
import type { ApprovalMode } from '@/lib/payments/types';
import { cn } from '@/lib/utils';
import type { CapiConfigUpdateResult } from './use-capi-config';
import type { CapiConfig, CapiConfigUpdatePayload } from './types';

const APPROVAL_MODES: readonly ApprovalMode[] = ['manual', 'auto'] as const;

interface ApprovalDraft {
  approvalMode: ApprovalMode;
  defaultCurrency: string;
  allowedAliases: string[];
}

interface FieldErrors {
  currency?: string;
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

function normalizeAliases(values: string[] | null | undefined): string[] {
  return Array.from(
    new Set(
      (values ?? []).map((alias) => alias.trim()).filter(Boolean)
    )
  );
}

function draftFromConfig(config: CapiConfig): ApprovalDraft {
  return {
    approvalMode: config.approval_mode === 'auto' ? 'auto' : 'manual',
    defaultCurrency: (config.default_currency || 'ARS').toUpperCase(),
    allowedAliases: normalizeAliases(config.allowed_aliases),
  };
}

export function ReceiptApprovalSecurityCard({
  config,
  saving,
  onSave,
}: {
  config: CapiConfig;
  saving: boolean;
  onSave: (patch: CapiConfigUpdatePayload) => Promise<CapiConfigUpdateResult>;
}) {
  const t = useTranslations('Receipts.approval');
  const locale = useLocale();

  const persisted = draftFromConfig(config);
  const baselineKey = JSON.stringify(persisted);

  const [draft, setDraft] = useState<ApprovalDraft>(() => persisted);
  const [aliasInput, setAliasInput] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const dirty = JSON.stringify(draft) !== baselineKey;

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  const currencyOptions = buildCurrencyOptions(
    draft.defaultCurrency || config.default_currency || 'ARS',
    locale
  );

  const patchDraft = (patch: Partial<ApprovalDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setSaveError(null);
  };

  const handleAddAlias = () => {
    if (saving) return;
    const value = aliasInput.trim();
    if (!value) return;
    if (
      draft.allowedAliases.some(
        (alias) => alias.toLowerCase() === value.toLowerCase()
      )
    ) {
      setAliasError(t('aliases.duplicate'));
      return;
    }
    if (draft.allowedAliases.length >= 200) {
      setAliasError(t('aliases.maxReached'));
      return;
    }
    patchDraft({ allowedAliases: [...draft.allowedAliases, value] });
    setAliasInput('');
    setAliasError(null);
  };

  const handleRemoveAlias = (value: string) => {
    if (saving) return;
    patchDraft({
      allowedAliases: draft.allowedAliases.filter((alias) => alias !== value),
    });
    setAliasError(null);
  };

  const handleDiscard = () => {
    if (saving) return;
    setDraft(JSON.parse(baselineKey) as ApprovalDraft);
    setAliasInput('');
    setAliasError(null);
    setFieldErrors({});
    setSaveError(null);
  };

  const handleSave = async () => {
    if (saving) return;
    const errors: FieldErrors = {};
    if (!/^[A-Z]{3}$/.test(draft.defaultCurrency.trim().toUpperCase())) {
      errors.currency = t('fields.currencyInvalid');
    }
    if (Object.values(errors).some(Boolean)) {
      setFieldErrors(errors);
      toast.error(t('validationFailed'));
      return;
    }
    setFieldErrors({});
    setSaveError(null);

    const payload: CapiConfigUpdatePayload = {
      default_currency: draft.defaultCurrency.trim().toUpperCase(),
      approval_mode: draft.approvalMode,
      allowed_aliases: normalizeAliases(draft.allowedAliases),
    };
    const result = await onSave(payload);
    if (result.ok) {
      toast.success(t('saveSuccess'));
      return;
    }
    const message = result.error ?? t('saveFailed');
    setSaveError(message);
    toast.error(message);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="border-border/70 bg-card-2/30 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed">
          <Info aria-hidden className="text-brand-cyan mt-0.5 size-3.5 shrink-0" />
          <span>{t('safetyNote')}</span>
        </p>

        <RadioGroup
          value={draft.approvalMode}
          onValueChange={(value) =>
            patchDraft({ approvalMode: value as ApprovalMode })
          }
          disabled={saving}
          aria-label={t('modeGroupLabel')}
          name="approval_mode"
          className="gap-2 sm:grid-cols-2"
        >
          {APPROVAL_MODES.map((mode) => (
            <RadioOptionCard
              key={mode}
              value={mode}
              selected={draft.approvalMode === mode}
              title={t(`modes.${mode}.name`)}
              description={t(`modes.${mode}.description`)}
              disabled={saving}
            />
          ))}
        </RadioGroup>

        <div className="max-w-xs">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="receipts-default-currency">
              {t('fields.currency')}
            </Label>
            <select
              id="receipts-default-currency"
              name="default_currency"
              value={draft.defaultCurrency}
              onChange={(e) => {
                patchDraft({ defaultCurrency: e.target.value });
                setFieldErrors((prev) => ({ ...prev, currency: undefined }));
              }}
              disabled={saving}
              aria-invalid={Boolean(fieldErrors.currency)}
              aria-describedby="receipts-currency-hint"
              className="border-input bg-card/50 text-foreground hover:border-primary/40 focus-visible:border-primary focus-visible:ring-primary/20 h-9 w-full rounded-lg border px-2.5 text-sm transition-[border-color,box-shadow] outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {currencyOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
            <p
              id="receipts-currency-hint"
              className={cn(
                'text-xs leading-relaxed',
                fieldErrors.currency
                  ? 'text-destructive'
                  : 'text-muted-foreground'
              )}
            >
              {fieldErrors.currency ?? t('fields.currencyHint')}
            </p>
          </div>
        </div>

        <div className="border-border/70 bg-background/25 flex flex-col gap-2 rounded-xl border p-3.5">
          <div>
            <Label htmlFor="receipts-alias-input">{t('aliases.label')}</Label>
            <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
              {t('aliases.description')}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="receipts-alias-input"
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
              placeholder={t('aliases.placeholder')}
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              disabled={saving || draft.allowedAliases.length >= 200}
              aria-invalid={Boolean(aliasError)}
              aria-describedby={aliasError ? 'receipts-alias-error' : undefined}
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
              {t('aliases.add')}
            </Button>
          </div>
          {aliasError ? (
            <p
              id="receipts-alias-error"
              role="alert"
              className="text-destructive text-xs"
            >
              {aliasError}
            </p>
          ) : null}
          {draft.allowedAliases.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              {t('aliases.empty')}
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
                    aria-label={t('aliases.remove', { value: alias })}
                    className="text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-primary/30 flex size-5 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
                  >
                    <X aria-hidden className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {saveError ? (
          <p role="alert" className="text-destructive text-xs break-words">
            {saveError}
          </p>
        ) : null}
      </CardContent>

      <CardFooter className="flex-wrap justify-between gap-3">
        <div className="min-w-0 text-xs" aria-live="polite">
          {dirty ? (
            <span className="text-foreground flex items-center gap-2 font-medium">
              <span
                aria-hidden
                className="bg-status-warning size-2 shrink-0 rounded-full"
              />
              {t('unsaved')}
            </span>
          ) : (
            <span className="text-muted-foreground flex items-center gap-1.5">
              <CheckCircle2 aria-hidden className="size-3.5 shrink-0" />
              {t('saved')}
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleDiscard}
              disabled={saving}
            >
              {t('discard')}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSave()}
            disabled={!dirty || saving}
            aria-busy={saving}
          >
            {saving ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : (
              <Save aria-hidden className="size-4" />
            )}
            {saving ? t('saving') : t('save')}
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}
