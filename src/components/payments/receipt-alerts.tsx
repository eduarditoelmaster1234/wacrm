'use client';

import { AlertTriangle, Copy, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';

import type { ReceiptListRow } from './types';

const KNOWN_REASONS = new Set([
  'not_a_receipt',
  'duplicate_operation',
  'duplicate_file',
  'visual_tampering',
  'manual_approval_required',
  'low_confidence',
  'receiver_not_configured',
  'receiver_mismatch',
  'missing_amount',
  'missing_currency',
  'missing_receiver',
  'missing_operation_id',
  'missing_receipt_date',
  'invalid_amount',
  'invalid_currency',
  'invalid_receipt_date',
  'receipt_date_in_future',
  'receipt_too_old',
  'visual_tampering_flags',
]);

const KNOWN_FLAGS = new Set([
  'inconsistent_typography',
  'misaligned_numbers',
  'editing_artifacts',
  'amount_inconsistency',
  'implausible_date',
  'overlapping_fields',
  'suspicious_visual_elements',
  'contradictory_information',
]);

const KNOWN_PROCESSING_ERRORS = new Set([
  'provider_not_configured',
  'invalid_key',
  'rate_limited',
  'timeout',
  'network_error',
  'provider_unavailable',
  'malformed_response',
  'provider_refused',
  'unsupported_file_type',
  'file_too_large',
  'mime_mismatch',
  'quota_exceeded',
  'quota_not_configured',
  'feature_disabled',
  'provider_error',
  'media_download_failed',
]);

type ReceiptT = ReturnType<typeof useTranslations>;

function reasonLabel(t: ReceiptT, reason: string): string {
  return KNOWN_REASONS.has(reason) ? t(`alerts.reasons.${reason}`) : reason;
}

function flagLabel(t: ReceiptT, flag: string): string {
  return KNOWN_FLAGS.has(flag) ? t(`alerts.flags.${flag}`) : flag;
}

function processingErrorLabel(t: ReceiptT, code: string): string {
  return KNOWN_PROCESSING_ERRORS.has(code) ? t(`alerts.errors.${code}`) : code;
}

type AlertTone = 'destructive' | 'warning' | 'magenta' | 'violet' | 'serious';

const TONE_CLASS: Record<AlertTone, string> = {
  destructive: 'border-destructive/25 bg-destructive/10 text-destructive',
  warning: 'border-status-warning/25 bg-status-warning/10 text-status-warning',
  magenta: 'border-magenta/25 bg-magenta/10 text-magenta',
  violet: 'border-brand-violet/25 bg-brand-violet/10 text-brand-violet',
  serious: 'border-status-serious/25 bg-status-serious/10 text-status-serious',
};

interface AlertItem {
  key: string;
  tone: AlertTone;
  icon: typeof AlertTriangle;
  text: string;
}

export function ReceiptAlerts({
  receipt,
  className,
}: {
  receipt: Pick<
    ReceiptListRow,
    | 'status'
    | 'rejection_reason'
    | 'processing_error'
    | 'visual_tampering_flags'
    | 'duplicate_of_receipt_id'
  >;
  className?: string;
}) {
  const t = useTranslations('Receipts');
  const items: AlertItem[] = [];

  const reason = receipt.rejection_reason?.trim() || null;
  const isDuplicate =
    receipt.status === 'duplicate' || Boolean(receipt.duplicate_of_receipt_id);

  if (
    reason &&
    receipt.status !== 'approved' &&
    receipt.status !== 'processing'
  ) {
    if (
      isDuplicate &&
      (reason === 'duplicate_file' || reason === 'duplicate_operation')
    ) {
      items.push({
        key: 'duplicate',
        tone: 'violet',
        icon: Copy,
        text: `${t('card.duplicateTitle')}: ${reasonLabel(t, reason)}`,
      });
    } else {
      const label =
        receipt.status === 'rejected'
          ? t('card.rejectionReason')
          : t('card.pendingReason');
      items.push({
        key: 'reason',
        tone: receipt.status === 'rejected' ? 'destructive' : 'warning',
        icon: AlertTriangle,
        text: `${label}: ${reasonLabel(t, reason)}`,
      });
    }
  } else if (isDuplicate) {
    items.push({
      key: 'duplicate',
      tone: 'violet',
      icon: Copy,
      text: `${t('card.duplicateTitle')}: ${t('card.duplicateDescription')}`,
    });
  }

  if (
    Array.isArray(receipt.visual_tampering_flags) &&
    receipt.visual_tampering_flags.length > 0
  ) {
    items.push({
      key: 'flags',
      tone: 'magenta',
      icon: ShieldAlert,
      text: `${t('card.tamperingTitle')}: ${receipt.visual_tampering_flags
        .map((flag) => flagLabel(t, flag))
        .join(' · ')}`,
    });
  }

  const processingError = receipt.processing_error?.trim() || null;
  if (processingError) {
    items.push({
      key: 'error',
      tone: 'serious',
      icon: AlertTriangle,
      text: `${t('card.processingError')}: ${processingErrorLabel(
        t,
        processingError
      )}`,
    });
  }

  if (items.length === 0) return null;

  return (
    <ul className={cn('flex flex-col gap-1.5', className)}>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <li
            key={item.key}
            className={cn(
              'flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug',
              TONE_CLASS[item.tone]
            )}
          >
            <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{item.text}</span>
          </li>
        );
      })}
    </ul>
  );
}
