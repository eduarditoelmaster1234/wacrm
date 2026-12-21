'use client';

import {
  Check,
  Clock,
  Landmark,
  Loader2,
  PencilLine,
  RefreshCw,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

import { CapiStatusIndicator, ReceiptStatusBadge } from './receipt-badges';
import { ReceiptAlerts } from './receipt-alerts';
import {
  canRetryReceiptCapi,
  formatConfidenceScore,
  formatReceiptAmount,
  formatReceiptDateTime,
  getReceiptCapiState,
  isApprovableReceipt,
  isRejectableReceipt,
  parseReceiptAmount,
} from './receipt-meta';
import type { ReceiptListRow } from './types';

function MetaItem({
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
    <div className="min-w-0">
      <dt className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
        {label}
      </dt>
      <dd className="mt-0.5">
        {value ? (
          <span
            title={value}
            className={cn(
              'text-foreground line-clamp-2 text-xs leading-snug break-all',
              mono ? 'font-mono text-[11px]' : 'font-medium tabular-nums'
            )}
          >
            {value}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">{fallback}</span>
        )}
      </dd>
    </div>
  );
}

export function ReceiptCard({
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
  const dateText = formatReceiptDateTime(
    receipt.receipt_datetime ?? receipt.created_at,
    locale
  );
  const sender = receipt.sender_name?.trim() || null;
  const bank = receipt.wallet_or_bank?.trim() || null;
  const receiver = receipt.receiver_name?.trim() || null;
  const operationId = receipt.operation_id?.trim() || null;
  const receiverAlias = receipt.receiver_alias_or_cbu?.trim() || null;
  const confidence = formatConfidenceScore(receipt.confidence_score, locale);
  const capiState = getReceiptCapiState(receipt);

  const showApprove = canReview && isApprovableReceipt(receipt.status);
  const showReject = canReview && isRejectableReceipt(receipt.status);
  const showRetry = canReview && canRetryReceiptCapi(receipt);
  const hasActions = showApprove || showReject || showRetry;

  return (
    <Card size="sm" className="min-w-0">
      <CardHeader className="gap-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {amountText ? (
              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <span className="font-heading text-foreground text-xl font-semibold tracking-tight tabular-nums">
                  {amountText}
                </span>
                {currency ? (
                  <span className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
                    {currency}
                  </span>
                ) : null}
              </div>
            ) : (
              <span className="text-muted-foreground text-sm font-medium">
                {t('card.amountMissing')}
              </span>
            )}
            {amountValue !== null && !currency ? (
              <p className="text-muted-foreground mt-0.5 text-[11px]">
                {t('card.currencyMissing')}
              </p>
            ) : null}
          </div>
          <ReceiptStatusBadge status={receipt.status} />
        </div>
        <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <Clock aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate tabular-nums">
            {dateText ?? t('card.dateMissing')}
          </span>
        </div>
      </CardHeader>

      <CardContent className="flex min-w-0 flex-col gap-3">
        <div className="flex items-start gap-2.5">
          <span className="bg-card-2 text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
            <Wallet aria-hidden className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p
              title={sender ?? undefined}
              className={cn(
                'truncate text-sm',
                sender ? 'text-foreground font-medium' : 'text-muted-foreground'
              )}
            >
              {sender ?? t('card.senderMissing')}
            </p>
            <p className="text-muted-foreground mt-1 flex min-w-0 items-center gap-1.5 text-xs">
              <Landmark aria-hidden className="size-3.5 shrink-0" />
              <span
                title={bank ?? undefined}
                className={cn('truncate', !bank && 'text-muted-foreground')}
              >
                {bank ?? t('card.bankMissing')}
              </span>
            </p>
            {receiver ? (
              <p
                title={receiver}
                className="text-muted-foreground mt-1 truncate text-xs"
              >
                <span>{t('card.receiverLabel')}:</span>{' '}
                <span className="text-foreground/85">{receiver}</span>
              </p>
            ) : null}
          </div>
        </div>

        <dl className="border-border/60 bg-background/25 grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-xl border p-3">
          <MetaItem
            label={t('card.operation')}
            value={operationId}
            fallback={t('card.notAvailable')}
            mono
          />
          <MetaItem
            label={t('card.receiverAlias')}
            value={receiverAlias}
            fallback={t('card.notAvailable')}
            mono
          />
          <MetaItem
            label={t('card.confidence')}
            value={confidence}
            fallback={t('card.confidenceMissing')}
          />
          <div className="min-w-0">
            <dt className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
              {t('card.capi')}
            </dt>
            <dd className="mt-0.5">
              <CapiStatusIndicator
                state={capiState}
                title={receipt.capi_last_error ?? undefined}
              />
            </dd>
          </div>
        </dl>

        <ReceiptAlerts receipt={receipt} />
      </CardContent>

      {hasActions ? (
        <CardFooter className="flex-wrap gap-2 p-3">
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
        </CardFooter>
      ) : null}
    </Card>
  );
}
