'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { ReceiptStatus } from '@/lib/payments/types';

import { RECEIPT_STATUS_BADGE_VARIANT } from './receipt-meta';
import type { ReceiptCapiState } from './types';

const STATUS_ICON: Record<ReceiptStatus, typeof CheckCircle2> = {
  processing: Loader2,
  pending_review: Clock,
  suspect_fake: ShieldAlert,
  approved: CheckCircle2,
  duplicate: Copy,
  rejected: XCircle,
  error: AlertTriangle,
};

export function ReceiptStatusBadge({
  status,
  className,
}: {
  status: ReceiptStatus;
  className?: string;
}) {
  const t = useTranslations('Receipts');
  const Icon = STATUS_ICON[status];

  return (
    <Badge
      variant={RECEIPT_STATUS_BADGE_VARIANT[status]}
      className={cn('gap-1 px-2', className)}
    >
      <Icon
        aria-hidden
        className={cn(status === 'processing' && 'animate-spin')}
      />
      {t(`statuses.${status}`)}
    </Badge>
  );
}

const CAPI_TEXT_CLASS: Record<ReceiptCapiState, string> = {
  sent: 'text-status-good',
  pending: 'text-brand-cyan',
  error: 'text-status-serious',
  permanent_error: 'text-destructive',
  not_sent: 'text-muted-foreground',
};

const CAPI_DOT_CLASS: Record<ReceiptCapiState, string> = {
  sent: 'bg-status-good',
  pending: 'bg-brand-cyan',
  error: 'bg-status-serious',
  permanent_error: 'bg-destructive',
  not_sent: 'bg-status-disabled',
};

export function CapiStatusIndicator({
  state,
  title,
  className,
}: {
  state: ReceiptCapiState;
  title?: string;
  className?: string;
}) {
  const t = useTranslations('Receipts');

  return (
    <span
      title={title}
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 text-xs font-medium',
        CAPI_TEXT_CLASS[state],
        className
      )}
    >
      <span
        aria-hidden
        className={cn('size-1.5 shrink-0 rounded-full', CAPI_DOT_CLASS[state])}
      />
      <span className="truncate">{t(`capi.${state}`)}</span>
    </span>
  );
}
