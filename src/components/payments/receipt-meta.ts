import type { ReceiptStatus } from '@/lib/payments/types';

import type {
  ReceiptCapiState,
  ReceiptListRow,
  ReceiptStatusFilter,
} from './types';

export type ReceiptBadgeVariant =
  | 'default'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'ghost'
  | 'success'
  | 'warning'
  | 'serious'
  | 'info'
  | 'violet'
  | 'magenta'
  | 'gold';

/** Every status the listing endpoint accepts, in filter display order. */
export const RECEIPT_FILTERS: readonly ReceiptStatusFilter[] = [
  'all',
  'processing',
  'pending_review',
  'suspect_fake',
  'approved',
  'duplicate',
  'rejected',
  'error',
] as const;

/** Statuses that the review route allows approving / rejecting. */
export const REVIEWABLE_STATUSES: readonly ReceiptStatus[] = [
  'pending_review',
  'suspect_fake',
  'error',
] as const;

export const RECEIPT_STATUS_BADGE_VARIANT: Record<
  ReceiptStatus,
  ReceiptBadgeVariant
> = {
  processing: 'info',
  pending_review: 'warning',
  suspect_fake: 'magenta',
  approved: 'success',
  duplicate: 'violet',
  rejected: 'destructive',
  error: 'serious',
};

export const RECEIPT_STATUS_DOT_CLASS: Record<ReceiptStatus, string> = {
  processing: 'bg-brand-cyan',
  pending_review: 'bg-status-warning',
  suspect_fake: 'bg-magenta',
  approved: 'bg-status-good',
  duplicate: 'bg-brand-violet',
  rejected: 'bg-destructive',
  error: 'bg-status-serious',
};

export function parseReceiptStatusFilter(
  raw: string | null
): ReceiptStatusFilter {
  if (raw && (RECEIPT_FILTERS as readonly string[]).includes(raw)) {
    return raw as ReceiptStatusFilter;
  }
  return 'all';
}

export function parsePageParam(raw: string | null): number {
  if (!raw) return 1;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, 100_000);
}

export function parseDateOnlyParam(raw: string | null): string | null {
  if (!raw) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

export function isApprovableReceipt(status: ReceiptStatus): boolean {
  return REVIEWABLE_STATUSES.includes(status);
}

export function isRejectableReceipt(status: ReceiptStatus): boolean {
  return REVIEWABLE_STATUSES.includes(status);
}

export function canRetryReceiptCapi(
  receipt: Pick<ReceiptListRow, 'status' | 'capi_sent' | 'capi_event_id'>
): boolean {
  return (
    receipt.status === 'approved' &&
    !receipt.capi_sent &&
    Boolean(receipt.capi_event_id)
  );
}

export function getReceiptCapiState(
  receipt: Pick<
    ReceiptListRow,
    | 'status'
    | 'capi_sent'
    | 'capi_sent_at'
    | 'capi_last_error'
    | 'capi_permanent_error'
  >
): ReceiptCapiState {
  if (receipt.capi_sent || receipt.capi_sent_at) return 'sent';
  if (receipt.capi_permanent_error) return 'permanent_error';
  if (receipt.capi_last_error) return 'error';
  if (receipt.status === 'approved') return 'pending';
  return 'not_sent';
}

export function parseReceiptAmount(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function receiptAmountInputValue(
  receipt: Pick<ReceiptListRow, 'amount'>
): string {
  if (receipt.amount === null || receipt.amount === undefined) return '';
  return String(receipt.amount).trim();
}

export function formatReceiptAmount(
  amount: unknown,
  currency: string | null | undefined,
  locale: string
): string | null {
  const numeric = parseReceiptAmount(amount);
  if (numeric === null) return null;
  const code = (currency ?? '').trim().toUpperCase();
  const fallbackNumberOf = () =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(numeric);

  if (!code) return fallbackNumberOf();
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(numeric);
  } catch {
    return `${code} ${fallbackNumberOf()}`;
  }
}

export function formatReceiptDateTime(
  iso: string | null | undefined,
  locale: string
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function formatDateOnly(value: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return value;
  }
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
      date
    );
  } catch {
    return value;
  }
}

export function dateOnlyToIso(
  value: string,
  boundary: 'start' | 'end'
): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date =
    boundary === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function formatConfidenceScore(
  value: unknown,
  locale: string
): string | null {
  const numeric = parseReceiptAmount(value);
  if (numeric === null || numeric < 0 || numeric > 1) return null;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'percent',
      maximumFractionDigits: 0,
    }).format(numeric);
  } catch {
    return `${Math.round(numeric * 100)}%`;
  }
}
