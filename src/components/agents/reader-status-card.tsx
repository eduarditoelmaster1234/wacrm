'use client';

import Link from 'next/link';
import { Info } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { CapiConfig } from '@/components/payments/types';

import { ReaderStatusBadge } from './reader-status-badge';

function formatResetDate(iso: string | null, locale: string): string | null {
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

export function ReaderStatusCard({
  config,
  enabled,
  saving,
  onEnabledChange,
}: {
  config: CapiConfig;
  enabled: boolean;
  saving: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const t = useTranslations('Agents.statusCard');
  const locale = useLocale();

  const used = config.receipts_used_this_month;
  const limit = config.monthly_receipt_limit;
  const usagePct =
    limit > 0
      ? Math.min(100, Math.max(0, Math.round((used / limit) * 100)))
      : 0;
  const usageTone =
    usagePct >= 100
      ? 'bg-destructive'
      : usagePct >= 80
        ? 'bg-status-warning'
        : 'bg-primary';
  const resetDate = formatResetDate(config.quota_reset_at, locale);
  const metaMissing = !config.dataset_id || !config.hasAccessToken;
  const aiMissing = !config.ai_provider || !config.hasAiApiKey;
  const numberFormat = new Intl.NumberFormat(locale, {
    useGrouping: 'always',
  });
  const usedLabel = numberFormat.format(used);
  const limitLabel = numberFormat.format(limit);
  const usageText = t('usageCount', { used: usedLabel, limit: limitLabel });

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>{t('title')}</CardTitle>
            <CardDescription className="mt-1">
              {t('description')}
            </CardDescription>
          </div>
          <ReaderStatusBadge config={config} />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="border-border/70 bg-background/25 flex items-center justify-between gap-4 rounded-xl border px-3.5 py-3">
          <div className="min-w-0">
            <Label htmlFor="reader-enabled" className="text-foreground text-sm">
              {t('toggleLabel')}
            </Label>
            <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
              {t('toggleHint')}
            </p>
            {enabled !== config.enabled ? (
              <p className="text-status-warning mt-1 text-xs">
                {t('pendingSave')}
              </p>
            ) : null}
          </div>
          <Switch
            id="reader-enabled"
            checked={enabled}
            onCheckedChange={onEnabledChange}
            disabled={saving}
            aria-label={t('toggleLabel')}
            className="shrink-0"
          />
        </div>

        {metaMissing ? (
          <p className="border-status-warning/25 bg-status-warning/10 text-status-warning flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed">
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {t('metaRequired')}{' '}
              <Link
                href="/settings?tab=receipts"
                className="hover:text-foreground font-medium underline underline-offset-2"
              >
                {t('metaRequiredLink')}
              </Link>
            </span>
          </p>
        ) : null}

        {aiMissing ? (
          <p className="border-status-warning/25 bg-status-warning/10 text-status-warning flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed">
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>{t('aiRequired')}</span>
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-foreground font-medium">
              {t('usageTitle')}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums">
              {usagePct}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={t('progressLabel')}
            aria-valuemin={0}
            aria-valuemax={Math.max(limit, 1)}
            aria-valuenow={used}
            aria-valuetext={usageText}
            className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
          >
            <div
              className={cn('h-full rounded-full', usageTone)}
              style={{ width: `${usagePct}%` }}
            />
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="tabular-nums">{usageText}</span>
            {resetDate ? (
              <span className="tabular-nums">
                {t('usageReset', { date: resetDate })}
              </span>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
