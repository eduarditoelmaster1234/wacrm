'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Gauge,
  Info,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/dashboard/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  classifyPaymentsHttpFailure,
  networkPaymentsFailure,
  readPaymentsApiError,
  unexpectedPaymentsFailure,
  type PaymentsApiFailure,
} from '@/lib/payments-ui/api-error';
import {
  getReceiptReaderUsage,
  isReceiptReaderReady,
} from '@/lib/payments-ui/receipt-reader';
import { cn } from '@/lib/utils';
import type { CapiConfig } from './types';

function CompactSkeleton() {
  return (
    <Card size="sm">
      <CardContent className="grid gap-4 p-4 md:grid-cols-2">
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-full max-w-sm" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-1.5 w-full rounded-full" />
          <Skeleton className="h-3 w-40" />
        </div>
      </CardContent>
    </Card>
  );
}

export function ReceiptReaderPanel() {
  const t = useTranslations('Receipts.reader');
  const locale = useLocale();
  const { accountId, canEditSettings, profileLoading } = useAuth();

  const loadedAccountIdRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const togglingRef = useRef(false);

  const [config, setConfig] = useState<CapiConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<PaymentsApiFailure | null>(null);
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);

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
      setToggleError(null);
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
    void fetchConfig();
  }, [accountId, canEditSettings, fetchConfig, profileLoading]);

  const handleToggle = useCallback(
    async (nextEnabled: boolean) => {
      if (!config || togglingRef.current) return;
      togglingRef.current = true;
      setToggling(true);
      setToggleError(null);
      try {
        const res = await fetch('/api/payments/capi-config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: nextEnabled }),
        });
        const data: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          const message =
            readPaymentsApiError(data).error ?? t('toggleError');
          setToggleError(message);
          toast.error(message);
          return;
        }
        if (!data || typeof data !== 'object') {
          const message = t('toggleError');
          setToggleError(message);
          toast.error(message);
          return;
        }
        setConfig(data as CapiConfig);
        toast.success(nextEnabled ? t('enabledToast') : t('pausedToast'));
      } catch {
        const message = t('networkError');
        setToggleError(message);
        toast.error(message);
      } finally {
        togglingRef.current = false;
        setToggling(false);
      }
    },
    [config, t]
  );

  if (profileLoading) return null;
  if (!canEditSettings || !accountId) return null;

  if (loading && !config) return <CompactSkeleton />;

  if (loadError || !config) {
    return (
      <Alert
        variant="destructive"
        className="border-destructive/30 bg-destructive/5"
      >
        <AlertTriangle aria-hidden className="size-4" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('loadFailed')}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchConfig()}
          >
            <RefreshCw aria-hidden className="size-3.5" />
            {t('retry')}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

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
              disabled={toggling || !ready}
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
            <p className="text-muted-foreground text-xs">
              {t('usageReset')}
            </p>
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
