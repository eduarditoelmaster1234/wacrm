'use client';

import Link from 'next/link';
import { LockKeyhole, ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/dashboard/skeleton';
import { PaymentsFailureAlert } from '@/components/payments/payments-failure-alert';
import { unexpectedPaymentsFailure } from '@/lib/payments-ui/api-error';
import {
  isExplicitAiProvider,
} from '@/lib/payments-ui/receipt-ai-meta';
import { cn } from '@/lib/utils';

import { ApiKeyCard } from './api-key-card';
import { ModelConfigCard } from './model-config-card';
import { ProviderSelectorCard } from './provider-selector-card';
import { ReaderStatusBadge } from './reader-status-badge';
import { ReaderStatusCard } from './reader-status-card';
import { SaveConfigCard } from './save-config-card';
import { useReceiptAiConfig } from './use-receipt-ai-config';

function AgentsSkeleton() {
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

export function ReceiptAiConfigView() {
  const t = useTranslations('Agents');
  const { accountId, canEditSettings, profileLoading } = useAuth();
  const state = useReceiptAiConfig({
    enabled: !profileLoading && canEditSettings && Boolean(accountId),
    accountId,
  });

  const header = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-heading text-foreground text-3xl font-semibold tracking-tight">
            {t('title')}
          </h1>
          {state.config ? <ReaderStatusBadge config={state.config} /> : null}
        </div>
        <p className="text-muted-foreground mt-1 max-w-[70ch] text-sm">
          {t('description')}
        </p>
      </div>
      <Link
        href="/receipts"
        className={cn(
          buttonVariants({ variant: 'outline' }),
          'shrink-0 gap-1.5 no-underline'
        )}
      >
        <ReceiptText aria-hidden className="size-4" />
        {t('header.openReceipts')}
      </Link>
    </div>
  );

  if (profileLoading) {
    return (
      <div className="flex max-w-3xl flex-col gap-5">
        {header}
        <p role="status" className="text-muted-foreground text-sm">
          {t('header.loading')}
        </p>
        <AgentsSkeleton />
      </div>
    );
  }

  if (!canEditSettings) {
    return (
      <div className="flex max-w-3xl flex-col gap-5">
        {header}
        <Card>
          <CardContent className="flex items-start gap-3 p-5">
            <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
              <LockKeyhole aria-hidden className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-foreground text-sm font-semibold">
                {t('header.restrictedTitle')}
              </h2>
              <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
                {t('header.restrictedDescription')}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (state.loading) {
    return (
      <div className="flex max-w-3xl flex-col gap-5">
        {header}
        <p role="status" className="text-muted-foreground text-sm">
          {t('header.loading')}
        </p>
        <AgentsSkeleton />
      </div>
    );
  }

  if (state.loadError || !state.config || !state.draft) {
    const failure = state.loadError ?? unexpectedPaymentsFailure();
    return (
      <div className="flex max-w-3xl flex-col gap-5">
        {header}
        <PaymentsFailureAlert
          failure={failure}
          onRetry={() => void state.retry()}
        />
      </div>
    );
  }

  const { config, draft } = state;
  const explicit = isExplicitAiProvider(draft.aiProvider);
  const showKeyCard = explicit || config.hasAiApiKey;

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {header}
      <div className="flex flex-col gap-4">
        <ReaderStatusCard
          config={config}
          enabled={draft.enabled}
          saving={state.saving}
          onEnabledChange={state.setEnabled}
        />

        <Card>
          <CardHeader>
            <CardTitle>{t('setup.title')}</CardTitle>
            <CardDescription>{t('setup.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <ProviderSelectorCard
              value={draft.aiProvider}
              onChange={state.setProvider}
              disabled={state.saving}
            />

            <p className="border-border/70 bg-card-2/30 text-muted-foreground rounded-lg border px-3 py-2 text-xs leading-relaxed">
              {t('providerCard.choiceHint')}
            </p>

            {explicit ? (
              <div className="border-border/60 flex flex-col gap-5 border-t pt-4">
                <ModelConfigCard
                  provider={draft.aiProvider}
                  model={draft.aiModel}
                  onChange={state.setModel}
                  disabled={state.saving}
                />
                {showKeyCard ? (
                  <ApiKeyCard
                    provider={draft.aiProvider}
                    savedProvider={config.ai_provider}
                    hasStoredKey={config.hasAiApiKey}
                    apiKeyInput={state.apiKeyInput}
                    clearPending={state.clearAiApiKey}
                    onApiKeyChange={state.setApiKeyInput}
                    onConfirmClear={state.confirmClearApiKey}
                    onUndoClear={state.undoClearApiKey}
                    disabled={state.saving}
                  />
                ) : null}
              </div>
            ) : showKeyCard ? (
              <div className="border-border/60 border-t pt-4">
                <ApiKeyCard
                  provider={draft.aiProvider}
                  savedProvider={config.ai_provider}
                  hasStoredKey={config.hasAiApiKey}
                  apiKeyInput={state.apiKeyInput}
                  clearPending={state.clearAiApiKey}
                  onApiKeyChange={state.setApiKeyInput}
                  onConfirmClear={state.confirmClearApiKey}
                  onUndoClear={state.undoClearApiKey}
                  disabled={state.saving}
                />
              </div>
            ) : (
              <p className="text-status-good flex items-start gap-2 rounded-lg border border-status-good/25 bg-status-good/10 px-3 py-2 text-xs leading-relaxed">
                {t('setup.platformReady')}
              </p>
            )}
          </CardContent>
        </Card>

        <SaveConfigCard
          dirty={state.dirty}
          saving={state.saving}
          justSaved={state.justSaved}
          error={state.saveError}
          onSave={() => void state.save()}
          onDiscard={state.discard}
        />
      </div>
    </div>
  );
}
