'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Gauge, Info, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  getReceiptReaderUsage,
  isReceiptReaderReady,
} from '@/lib/payments-ui/receipt-reader';
import { cn } from '@/lib/utils';
import type { CapiConfigUpdateResult } from './use-capi-config';
import type { CapiConfig } from './types';

export function ReceiptReaderPanel({
  config,
  saving,
  onToggle,
}: {
  config: CapiConfig;
  saving: boolean;
  onToggle: (enabled: boolean) => Promise<CapiConfigUpdateResult>;
}) {
  const t = useTranslations('Receipts.reader');
  const locale = useLocale();
  const [toggleError, setToggleError] = useState<string | null>(null);

  const ready = isReceiptReaderReady(config);
  const active = config.enabled && ready;
  const usage = getReceiptReaderUsage(config);
  const numberFormat = new Intl.NumberFormat(locale, { useGrouping: 'always' });
  const usedLabel = numberFormat.format(usage.used);
  const limitLabel = numberFormat.format(usage.limit);
  const usageText = t('usageCount', { used: usedLabel, limit: limitLabel });
  const progressTone =
    usage.state === 'limit_reached'
      ? 'bg-destructive'
      : usage.state === 'near_limit'
        ? 'bg-status-warning'
        : 'bg-primary';

  const handleToggle = async (nextEnabled: boolean) => {
    setToggleError(null);
    const result = await onToggle(nextEnabled);
    if (result.ok) {
      toast.success(nextEnabled ? t('enabledToast') : t('pausedToast'));
      return;
    }
    const message = result.error ?? t('toggleError');
    setToggleError(message);
    toast.error(message);
  };

  return (
    <Card size="sm">
      <CardContent className="grid gap-4 p-4 md:grid-cols-2 md:gap-0 md:p-0">
        <section className="flex min-w-0 flex-col gap-3 md:p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2">
                <Zap aria-hidden className="text-primary size-4 shrink-0" />
                {t('title')}
              </CardTitle>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                {t('description')}
              </CardDescription>
            </div>
            <Badge
              variant={active ? 'success' : 'secondary'}
              className="gap-1 px-2"
            >
              <span
                aria-hidden
                className={cn(
                  'size-1.5 rounded-full',
                  active ? 'bg-status-good' : 'bg-muted-foreground'
                )}
              />
              {active ? t('active') : t('paused')}
            </Badge>
          </div>

          <div className="border-border/70 bg-background/25 flex items-center justify-between gap-4 rounded-xl border px-3.5 py-2.5">
            <div className="min-w-0">
              <Label
                htmlFor="receipt-auto-processing"
                className="text-foreground text-sm"
              >
                {t('toggleLabel')}
              </Label>
              <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                {active ? t('activeHint') : t('pausedHint')}
              </p>
            </div>
            <Switch
              id="receipt-auto-processing"
              checked={active}
              onCheckedChange={(checked) => void handleToggle(checked)}
              disabled={saving || !ready}
              aria-label={t('toggleLabel')}
              className="shrink-0"
            />
          </div>

          {!ready ? (
            <Alert className="border-status-warning/25 bg-status-warning/10 text-status-warning px-3 py-2">
              <Info aria-hidden className="size-3.5" />
              <AlertDescription className="text-status-warning text-xs leading-relaxed">
                <span>{t('missingConfig')} </span>
                <Link
                  href="/meta-capi"
                  className="hover:text-foreground font-medium underline underline-offset-2"
                >
                  {t('configureLink')}
                </Link>
              </AlertDescription>
            </Alert>
          ) : null}

          {toggleError ? (
            <p role="alert" className="text-destructive text-xs break-words">
              {toggleError}
            </p>
          ) : null}
        </section>

        <section className="border-border/70 flex min-w-0 flex-col gap-2.5 border-t pt-4 md:border-t-0 md:border-l md:pt-4 md:pr-4 md:pb-4 md:pl-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-foreground flex items-center gap-2 text-sm leading-none font-semibold">
              <Gauge aria-hidden className="text-primary size-4 shrink-0" />
              {t('usageTitle')}
            </h3>
            <span className="text-muted-foreground text-xs tabular-nums">
              {usage.percent}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-label={t('progressLabel')}
            aria-valuemin={0}
            aria-valuemax={Math.max(usage.limit, 1)}
            aria-valuenow={usage.used}
            aria-valuetext={usageText}
            className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
          >
            <div
              className={cn('h-full rounded-full transition-[width]', progressTone)}
              style={{ width: `${usage.percent}%` }}
            />
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-foreground text-xs font-medium tabular-nums">
              {usageText}
            </p>
            <p className="text-muted-foreground text-xs">{t('usageReset')}</p>
          </div>

          {usage.state === 'limit_reached' ? (
            <p role="status" className="text-destructive text-xs leading-relaxed">
              {t('limitReached')}
            </p>
          ) : usage.state === 'near_limit' ? (
            <p
              role="status"
              className="text-status-warning text-xs leading-relaxed"
            >
              {t('nearLimit')}
            </p>
          ) : null}
        </section>
      </CardContent>
    </Card>
  );
}
