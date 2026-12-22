'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Info,
  ReceiptText,
  RefreshCw,
  X,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { useCan } from '@/hooks/use-can';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Skeleton } from '@/components/dashboard/skeleton';
import {
  classifyPaymentsHttpFailure,
  networkPaymentsFailure,
  unexpectedPaymentsFailure,
  type PaymentsApiFailure,
} from '@/lib/payments-ui/api-error';
import { cn } from '@/lib/utils';
import type { ReceiptStatus } from '@/lib/payments/types';

import { PaymentsFailureAlert } from './payments-failure-alert';
import { ReceiptCard } from './receipt-card';
import { ReceiptConfigurationPanels } from './receipt-configuration-panels';
import { ReceiptReviewDialogs } from './receipt-review-dialogs';
import {
  RECEIPT_FILTERS,
  RECEIPT_STATUS_DOT_CLASS,
  dateOnlyToIso,
  formatDateOnly,
  parseDateOnlyParam,
  parsePageParam,
  parseReceiptStatusFilter,
} from './receipt-meta';
import { useReceiptReview } from './use-receipt-review';
import type {
  ReceiptListResponse,
  ReceiptListRow,
  ReceiptPagination,
  ReceiptStatusFilter,
} from './types';

const PAGE_SIZE = 12;

const COUNT_STATUSES: readonly ReceiptStatus[] = [
  'processing',
  'pending_review',
  'suspect_fake',
  'approved',
  'duplicate',
  'rejected',
  'error',
] as const;

const HOW_IT_WORKS_STEPS = [
  'detect',
  'duplicate',
  'ai',
  'fraud',
  'review',
  'capi',
] as const;

interface ReceiptCounts {
  all: number | null;
  byStatus: Record<ReceiptStatus, number | null>;
}

interface QueryPatch {
  status?: ReceiptStatusFilter | null;
  page?: number | null;
  from?: string | null;
  to?: string | null;
}

function emptyCounts(): ReceiptCounts {
  return {
    all: null,
    byStatus: {
      processing: null,
      pending_review: null,
      suspect_fake: null,
      approved: null,
      duplicate: null,
      rejected: null,
      error: null,
    },
  };
}

function buildDateParams(
  from: string | null,
  to: string | null
): URLSearchParams {
  const params = new URLSearchParams();
  if (from) {
    const iso = dateOnlyToIso(from, 'start');
    if (iso) params.set('from', iso);
  }
  if (to) {
    const iso = dateOnlyToIso(to, 'end');
    if (iso) params.set('to', iso);
  }
  return params;
}

function ReceiptsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4">
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={index}
          className="border-border/70 bg-card flex flex-col gap-3 rounded-2xl border p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      ))}
    </div>
  );
}

function DateFilterPopover({
  from,
  to,
  active,
  onApply,
}: {
  from: string | null;
  to: string | null;
  active: boolean;
  onApply: (from: string | null, to: string | null) => void;
}) {
  const t = useTranslations('Receipts');
  const [open, setOpen] = useState(false);
  const [fromDraft, setFromDraft] = useState(from ?? '');
  const [toDraft, setToDraft] = useState(to ?? '');
  const [error, setError] = useState<string | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setFromDraft(from ?? '');
      setToDraft(to ?? '');
      setError(null);
    }
    setOpen(next);
  };

  const apply = () => {
    if (fromDraft && toDraft && fromDraft > toDraft) {
      setError(t('page.dateInvalid'));
      return;
    }
    onApply(fromDraft || null, toDraft || null);
    setOpen(false);
  };

  const clear = () => {
    setFromDraft('');
    setToDraft('');
    setError(null);
    onApply(null, null);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={<Button type="button" variant="outline" />}
        aria-label={t('page.dateFilter')}
      >
        <CalendarDays aria-hidden className="size-4" />
        <span className="hidden sm:inline">{t('page.dateFilter')}</span>
        {active ? (
          <span
            aria-hidden
            className="bg-brand-cyan inline-flex size-1.5 rounded-full"
          />
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <PopoverHeader>
          <PopoverTitle>{t('page.dateFilter')}</PopoverTitle>
        </PopoverHeader>
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="receipts-filter-from">{t('page.from')}</Label>
            <Input
              id="receipts-filter-from"
              name="from"
              type="date"
              value={fromDraft}
              onChange={(e) => {
                setFromDraft(e.target.value);
                if (error) setError(null);
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="receipts-filter-to">{t('page.to')}</Label>
            <Input
              id="receipts-filter-to"
              name="to"
              type="date"
              value={toDraft}
              onChange={(e) => {
                setToDraft(e.target.value);
                if (error) setError(null);
              }}
            />
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={clear}
            disabled={!from && !to && !fromDraft && !toDraft}
          >
            {t('page.clear')}
          </Button>
          <Button type="button" size="sm" onClick={apply}>
            {t('page.apply')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function ReceiptsView() {
  const t = useTranslations('Receipts');
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const canReview = useCan('send-messages');

  const status = parseReceiptStatusFilter(searchParams.get('status'));
  const page = parsePageParam(searchParams.get('page'));
  const from = parseDateOnlyParam(searchParams.get('from'));
  const to = parseDateOnlyParam(searchParams.get('to'));

  const [receipts, setReceipts] = useState<ReceiptListRow[] | null>(null);
  const [pagination, setPagination] = useState<ReceiptPagination | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loadedKeyRef = useRef<string | null>(null);
  const [listError, setListError] = useState<PaymentsApiFailure | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [countsNonce, setCountsNonce] = useState(0);
  const [counts, setCounts] = useState<ReceiptCounts | null>(null);
  const [countsLoading, setCountsLoading] = useState(true);

  const queryKey = `${status}|${page}|${from ?? ''}|${to ?? ''}`;
  const showLoading = loadedKey !== queryKey;

  const listParams = useMemo(() => {
    const params = buildDateParams(from, to);
    if (status !== 'all') params.set('status', status);
    params.set('page', String(page));
    params.set('limit', String(PAGE_SIZE));
    return params.toString();
  }, [from, page, status, to]);

  const updateQuery = useCallback(
    (patch: QueryPatch) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (
          value === null ||
          value === undefined ||
          value === 'all' ||
          (key === 'page' && value === 1)
        ) {
          params.delete(key);
        } else {
          params.set(key, String(value));
        }
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const isNewQuery = loadedKeyRef.current !== queryKey;

    (async () => {
      if (!isNewQuery) setRefreshing(true);
      setListError(null);
      try {
        const res = await fetch(`/api/payments/receipts?${listParams}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data: unknown = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setListError(classifyPaymentsHttpFailure(res.status, data));
          loadedKeyRef.current = queryKey;
          setLoadedKey(queryKey);
          return;
        }
        const parsed =
          data && typeof data === 'object'
            ? (data as Partial<ReceiptListResponse>)
            : null;
        if (!parsed || !Array.isArray(parsed.receipts)) {
          setListError(unexpectedPaymentsFailure());
          loadedKeyRef.current = queryKey;
          setLoadedKey(queryKey);
          return;
        }
        const rows = parsed.receipts as ReceiptListRow[];
        const pag = parsed.pagination;
        setReceipts(rows);
        setPagination({
          page:
            typeof pag?.page === 'number' && Number.isFinite(pag.page)
              ? pag.page
              : page,
          limit:
            typeof pag?.limit === 'number' && Number.isFinite(pag.limit)
              ? pag.limit
              : PAGE_SIZE,
          total:
            typeof pag?.total === 'number' && Number.isFinite(pag.total)
              ? pag.total
              : rows.length,
        });
        loadedKeyRef.current = queryKey;
        setLoadedKey(queryKey);
      } catch (err) {
        if (cancelled) return;
        if ((err as { name?: string } | null)?.name === 'AbortError') return;
        console.error('[receipts] list error:', err);
        setListError(networkPaymentsFailure());
        loadedKeyRef.current = queryKey;
        setLoadedKey(queryKey);
      } finally {
        if (!cancelled) setRefreshing(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [listParams, queryKey, refreshNonce, t, page]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const base = buildDateParams(from, to);
    base.set('page', '1');
    base.set('limit', '1');

    const countFor = async (
      statusValue?: ReceiptStatus
    ): Promise<number | null> => {
      const params = new URLSearchParams(base);
      if (statusValue) params.set('status', statusValue);
      try {
        const res = await fetch(`/api/payments/receipts?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data: unknown = await res.json().catch(() => null);
        if (!res.ok) return null;
        const total =
          data && typeof data === 'object'
            ? (data as { pagination?: { total?: unknown } }).pagination?.total
            : null;
        return typeof total === 'number' && Number.isFinite(total)
          ? total
          : null;
      } catch {
        return null;
      }
    };

    (async () => {
      setCountsLoading(true);
      try {
        const [all, ...byStatusValues] = await Promise.all([
          countFor(),
          ...COUNT_STATUSES.map((statusValue) => countFor(statusValue)),
        ]);
        if (cancelled) return;
        const next = emptyCounts();
        next.all = all;
        COUNT_STATUSES.forEach((statusValue, index) => {
          next.byStatus[statusValue] = byStatusValues[index] ?? null;
        });
        setCounts(next);
      } finally {
        if (!cancelled) setCountsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [countsNonce, from, to]);

  const totalPages = pagination
    ? Math.max(1, Math.ceil(pagination.total / Math.max(1, pagination.limit)))
    : 1;

  useEffect(() => {
    if (!pagination || listError) return;
    if (page > totalPages) {
      updateQuery({ page: totalPages === 1 ? null : totalPages });
    }
  }, [listError, page, pagination, totalPages, updateQuery]);

  const handleUpdated = useCallback(
    (updated: ReceiptListRow) => {
      setReceipts((prev) => {
        if (!prev) return prev;
        if (status !== 'all' && updated.status !== status) {
          return prev.filter((row) => row.id !== updated.id);
        }
        return prev.map((row) =>
          row.id === updated.id ? { ...row, ...updated } : row
        );
      });
      setCountsNonce((n) => n + 1);
      setRefreshNonce((n) => n + 1);
    },
    [status]
  );

  const review = useReceiptReview(handleUpdated);

  const handleRetry = useCallback(() => {
    loadedKeyRef.current = null;
    setLoadedKey(null);
    setListError(null);
    setRefreshNonce((n) => n + 1);
    setCountsNonce((n) => n + 1);
  }, []);

  const handleRefresh = useCallback(() => {
    if (listError || receipts === null) {
      handleRetry();
      return;
    }
    setRefreshNonce((n) => n + 1);
    setCountsNonce((n) => n + 1);
  }, [handleRetry, listError, receipts]);

  const summary = useMemo(() => {
    if (countsLoading) return t('page.summaryLoading');
    if (
      !counts ||
      counts.all === null ||
      counts.byStatus.pending_review === null ||
      counts.byStatus.suspect_fake === null ||
      counts.byStatus.approved === null
    ) {
      return t('page.summaryUnavailable');
    }
    return t('page.summary', {
      total: counts.all,
      pending:
        counts.byStatus.pending_review + counts.byStatus.suspect_fake,
      approved: counts.byStatus.approved,
    });
  }, [counts, countsLoading, t]);

  const fromLabel = from ? formatDateOnly(from, locale) : null;
  const toLabel = to ? formatDateOnly(to, locale) : null;
  const hasDateFilter = Boolean(from || to);
  const dateRangeLabel =
    fromLabel && toLabel
      ? `${fromLabel} – ${toLabel}`
      : fromLabel
        ? t('page.activeDateFrom', { date: fromLabel })
        : toLabel
          ? t('page.activeDateTo', { date: toLabel })
          : null;

  const handleClearAll = () => {
    updateQuery({ status: null, from: null, to: null, page: null });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="font-heading text-foreground text-3xl font-semibold tracking-tight">
              {t('page.title')}
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">{summary}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DateFilterPopover
              from={from}
              to={to}
              active={hasDateFilter}
              onApply={(nextFrom, nextTo) =>
                updateQuery({ from: nextFrom, to: nextTo, page: null })
              }
            />
            <Button
              type="button"
              variant="outline"
              onClick={handleRefresh}
              disabled={showLoading || refreshing}
              aria-busy={refreshing}
            >
              <RefreshCw
                aria-hidden
                className={cn('size-4', refreshing && 'animate-spin')}
              />
              {refreshing ? t('page.refreshing') : t('page.refresh')}
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div
            role="group"
            aria-label={t('page.statusFilterLabel')}
            className="flex gap-1.5 overflow-x-auto pb-1"
          >
            {RECEIPT_FILTERS.map((filter) => {
              const active = status === filter;
              const count =
                filter === 'all' ? counts?.all : counts?.byStatus[filter];
              return (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    updateQuery({
                      status: filter === 'all' ? null : filter,
                      page: null,
                    })
                  }
                  className={cn(
                    'focus-visible:ring-primary/25 inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none',
                    active
                      ? 'border-primary/40 bg-primary/12 text-primary'
                      : 'border-border/70 bg-card/60 text-muted-foreground hover:border-primary/30 hover:bg-card-2/60 hover:text-foreground'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      filter === 'all'
                        ? active
                          ? 'bg-primary'
                          : 'bg-muted-foreground'
                        : RECEIPT_STATUS_DOT_CLASS[filter]
                    )}
                  />
                  <span>
                    {filter === 'all'
                      ? t('statuses.all')
                      : t(`statuses.${filter}`)}
                  </span>
                  {typeof count === 'number' ? (
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[10px] tabular-nums',
                        active
                          ? 'bg-primary/15 text-primary'
                          : 'bg-muted text-muted-foreground'
                      )}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {dateRangeLabel ? (
            <div>
              <span className="border-brand-cyan/35 bg-brand-cyan/10 text-brand-cyan inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs">
                <CalendarDays aria-hidden className="size-3.5" />
                <span>{dateRangeLabel}</span>
                <button
                  type="button"
                  onClick={() =>
                    updateQuery({ from: null, to: null, page: null })
                  }
                  aria-label={t('page.clearDateFilter')}
                  className="hover:bg-brand-cyan/15 focus-visible:ring-brand-cyan rounded-full p-0.5 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="@container">
        {showLoading ? (
          <ReceiptsSkeleton />
        ) : listError ? (
          <PaymentsFailureAlert
            failure={listError}
            onRetry={handleRetry}
            retrying={refreshing}
          />
        ) : receipts && receipts.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4">
            {receipts.map((receipt) => (
              <ReceiptCard
                key={receipt.id}
                receipt={receipt}
                canReview={canReview}
                busy={review.busyIds.has(receipt.id)}
                onApprove={(row) => review.openApprove(row)}
                onEditAmount={(row) =>
                  review.openApprove(row, { focusAmount: true })
                }
                onReject={(row) => review.openReject(row)}
                onRetry={(row) => void review.retryCapi(row)}
              />
            ))}
          </div>
        ) : (
          <div className="border-border bg-card/50 flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-14 text-center">
            <span className="bg-card-2 text-primary flex size-12 items-center justify-center rounded-2xl">
              <ReceiptText aria-hidden className="size-5" />
            </span>
            <h2 className="font-heading text-foreground mt-3 text-base font-semibold">
              {hasDateFilter || status !== 'all'
                ? t('page.emptyFilteredTitle')
                : t('page.emptyTitle')}
            </h2>
            <p className="text-muted-foreground mt-1 max-w-sm text-sm">
              {hasDateFilter || status !== 'all'
                ? t('page.emptyFilteredDescription')
                : t('page.emptyDescription')}
            </p>
            {hasDateFilter || status !== 'all' ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={handleClearAll}
              >
                {t('page.clearFilters')}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {!showLoading && !listError && pagination && pagination.total > 0 ? (
        <div className="border-border/60 flex flex-col items-center justify-between gap-3 border-t pt-4 sm:flex-row">
          <p className="text-muted-foreground text-xs tabular-nums">
            {t('page.pagination', { page, totalPages })}
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                updateQuery({ page: page - 1 <= 1 ? null : page - 1 })
              }
              disabled={page <= 1 || refreshing}
            >
              <ChevronLeft aria-hidden className="size-4" />
              {t('page.previous')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => updateQuery({ page: page + 1 })}
              disabled={page >= totalPages || refreshing}
            >
              {t('page.next')}
              <ChevronRight aria-hidden className="size-4" />
            </Button>
          </div>
        </div>
      ) : null}

      <ReceiptConfigurationPanels />

      <Accordion className="border-border/60 bg-card/40 rounded-xl border px-4">
        <AccordionItem value="how-it-works" className="border-b-0">
          <AccordionTrigger className="text-muted-foreground hover:text-foreground py-3 text-sm font-medium hover:no-underline">
            <span className="flex items-center gap-2">
              <Info aria-hidden className="size-4" />
              {t('page.howItWorks')}
            </span>
          </AccordionTrigger>
          <AccordionContent className="pb-4">
            <ol className="grid gap-3 sm:grid-cols-2">
              {HOW_IT_WORKS_STEPS.map((step, index) => (
                <li key={step} className="flex min-w-0 gap-2.5">
                  <span className="bg-card-2 text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-foreground text-xs font-medium">
                      {t(`page.howItWorksSteps.${step}`)}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                      {t(`page.howItWorksSteps.${step}Desc`)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      <ReceiptReviewDialogs controller={review} />
    </div>
  );
}
