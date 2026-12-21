'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Loader2,
  PencilLine,
  ReceiptText,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { CapiStatusIndicator, ReceiptStatusBadge } from './receipt-badges';
import { ReceiptAlerts } from './receipt-alerts';
import { ReceiptReviewDialogs } from './receipt-review-dialogs';
import {
  canRetryReceiptCapi,
  formatReceiptAmount,
  getReceiptCapiState,
  isApprovableReceipt,
  isRejectableReceipt,
  parseReceiptAmount,
} from './receipt-meta';
import { useReceiptReview } from './use-receipt-review';
import type { ReceiptListRow } from './types';

function InfoLine({
  label,
  value,
  fallback,
  mono = false,
}: {
  label: string;
  value: string | null;
  fallback: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0 text-xs">
      <span className="text-muted-foreground">{label}: </span>
      {value ? (
        <span
          title={value}
          className={cn(
            'text-foreground/90 break-words',
            mono && 'font-mono text-[11px] break-all'
          )}
        >
          {value}
        </span>
      ) : (
        <span className="text-muted-foreground">{fallback}</span>
      )}
    </div>
  );
}

function InboxReceiptRow({
  receipt,
  canReview,
  busy,
  onApprove,
  onEditAmount,
  onReject,
  onRetry,
}: {
  receipt: ReceiptListRow;
  canReview: boolean;
  busy: boolean;
  onApprove: (receipt: ReceiptListRow) => void;
  onEditAmount: (receipt: ReceiptListRow) => void;
  onReject: (receipt: ReceiptListRow) => void;
  onRetry: (receipt: ReceiptListRow) => void;
}) {
  const t = useTranslations('Receipts');
  const locale = useLocale();

  const amountValue = parseReceiptAmount(receipt.amount);
  const amountText = formatReceiptAmount(
    receipt.amount,
    receipt.currency,
    locale
  );
  const currency = receipt.currency?.trim().toUpperCase() || null;
  const sender = receipt.sender_name?.trim() || null;
  const bank = receipt.wallet_or_bank?.trim() || null;
  const operationId = receipt.operation_id?.trim() || null;
  const capiState = getReceiptCapiState(receipt);

  const showApprove = canReview && isApprovableReceipt(receipt.status);
  const showReject = canReview && isRejectableReceipt(receipt.status);
  const showRetry = canReview && canRetryReceiptCapi(receipt);
  const hasActions = showApprove || showReject || showRetry;

  return (
    <div className="border-border/70 bg-background/45 rounded-xl border px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {amountText ? (
              <span className="font-heading text-foreground text-base font-semibold tracking-tight tabular-nums">
                {amountText}
              </span>
            ) : (
              <span className="text-muted-foreground text-xs">
                {t('card.amountMissing')}
              </span>
            )}
            {currency ? (
              <span className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
                {currency}
              </span>
            ) : null}
            {amountValue !== null && !currency ? (
              <span className="text-muted-foreground text-[11px]">
                {t('card.currencyMissing')}
              </span>
            ) : null}
            <ReceiptStatusBadge status={receipt.status} />
          </div>
          <div className="text-muted-foreground flex items-center gap-1.5 text-[11px]">
            <span>{t('card.capi')}</span>
            <CapiStatusIndicator
              state={capiState}
              title={receipt.capi_last_error ?? undefined}
            />
          </div>
        </div>

        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
          <InfoLine
            label={t('card.senderLabel')}
            value={sender}
            fallback={t('card.senderMissing')}
          />
          <InfoLine
            label={t('card.bankLabel')}
            value={bank}
            fallback={t('card.bankMissing')}
          />
          <InfoLine
            label={t('card.operation')}
            value={operationId}
            fallback={t('card.notAvailable')}
            mono
          />
        </div>

        <ReceiptAlerts receipt={receipt} />

        {hasActions ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {showApprove ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onApprove(receipt)}
                  disabled={busy}
                  aria-busy={busy}
                >
                  {busy ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Check aria-hidden className="size-3.5" />
                  )}
                  {t('actions.approve')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onEditAmount(receipt)}
                  disabled={busy}
                >
                  <PencilLine aria-hidden className="size-3.5" />
                  {t('actions.editAmount')}
                </Button>
              </>
            ) : null}
            {showReject ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => onReject(receipt)}
                disabled={busy}
              >
                <XCircle aria-hidden className="size-3.5" />
                {t('actions.reject')}
              </Button>
            ) : null}
            {showRetry ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onRetry(receipt)}
                disabled={busy}
                aria-busy={busy}
              >
                {busy ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <RefreshCw aria-hidden className="size-3.5" />
                )}
                {busy ? t('actions.retrying') : t('actions.retryCapi')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function InboxReceiptCard({
  conversationId,
  resyncToken = 0,
}: {
  conversationId: string;
  resyncToken?: number;
}) {
  const t = useTranslations('Receipts');
  const { canSendMessages: canReview } = useAuth();
  const [receipts, setReceipts] = useState<ReceiptListRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    (async () => {
      try {
        const res = await fetch(
          `/api/payments/receipts?conversation_id=${encodeURIComponent(
            conversationId
          )}&limit=5&page=1`,
          { cache: 'no-store', signal: controller.signal }
        );
        const data: unknown = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          console.error(
            '[inbox receipts] load failed:',
            res.status,
            data && typeof data === 'object'
              ? (data as { error?: unknown }).error
              : null
          );
          return;
        }
        const rows =
          data &&
          typeof data === 'object' &&
          Array.isArray((data as { receipts?: unknown }).receipts)
            ? ((data as { receipts: ReceiptListRow[] }).receipts ?? [])
            : [];
        setReceipts(rows);
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') return;
        console.error('[inbox receipts] network error:', err);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [conversationId, resyncToken]);

  const handleUpdated = useCallback((updated: ReceiptListRow) => {
    setReceipts((prev) => {
      if (!prev) return prev;
      return prev.map((row) =>
        row.id === updated.id ? { ...row, ...updated } : row
      );
    });
  }, []);

  const review = useReceiptReview(handleUpdated);

  if (!receipts || receipts.length === 0) return null;

  return (
    <section
      aria-label={t('inbox.sectionLabel')}
      className="border-border/70 bg-card/85 shrink-0 border-b px-3 py-2 backdrop-blur-sm sm:px-4"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2">
        <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
          <ReceiptText aria-hidden className="text-primary size-3.5" />
          <span>{t('inbox.title')}</span>
          {receipts.length > 1 ? (
            <>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{receipts.length}</span>
            </>
          ) : null}
        </div>
        {receipts.map((receipt) => (
          <InboxReceiptRow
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
      <ReceiptReviewDialogs controller={review} />
    </section>
  );
}
