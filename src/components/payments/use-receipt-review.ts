'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import type {
  ReceiptListRow,
  ReceiptReviewPayload,
  ReceiptReviewResponse,
} from './types';

export interface ApproveTarget {
  receipt: ReceiptListRow;
  focusAmount: boolean;
}

export interface ReceiptReviewController {
  busyIds: ReadonlySet<string>;
  approveTarget: ApproveTarget | null;
  rejectTarget: ReceiptListRow | null;
  approveSubmitting: boolean;
  rejectSubmitting: boolean;
  approveError: string | null;
  rejectError: string | null;
  openApprove: (
    receipt: ReceiptListRow,
    opts?: { focusAmount?: boolean }
  ) => void;
  openReject: (receipt: ReceiptListRow) => void;
  closeApprove: () => void;
  closeReject: () => void;
  clearApproveError: () => void;
  clearRejectError: () => void;
  submitApprove: (amount: string) => Promise<void>;
  submitReject: (reason: string) => Promise<void>;
  retryCapi: (receipt: ReceiptListRow) => Promise<void>;
}

export function useReceiptReview(
  onUpdated: (receipt: ReceiptListRow) => void
): ReceiptReviewController {
  const t = useTranslations('Receipts');
  const mountedRef = useRef(true);
  const busyRef = useRef<Set<string>>(new Set());
  const approveSubmittingRef = useRef(false);
  const rejectSubmittingRef = useRef(false);

  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [approveTarget, setApproveTarget] = useState<ApproveTarget | null>(
    null
  );
  const [rejectTarget, setRejectTarget] = useState<ReceiptListRow | null>(null);
  const [approveSubmitting, setApproveSubmitting] = useState(false);
  const [rejectSubmitting, setRejectSubmitting] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const markBusy = useCallback((id: string, busy: boolean) => {
    if (busy) busyRef.current.add(id);
    else busyRef.current.delete(id);
    if (mountedRef.current) setBusyIds(new Set(busyRef.current));
  }, []);

  const postReview = useCallback(
    async (
      receiptId: string,
      payload: ReceiptReviewPayload
    ): Promise<{ receipt?: ReceiptListRow; error?: string }> => {
      try {
        const res = await fetch(
          `/api/payments/receipts/${encodeURIComponent(receiptId)}/review`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        );
        const data: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          const body =
            data && typeof data === 'object'
              ? (data as { error?: unknown })
              : null;
          const message =
            typeof body?.error === 'string' && body.error.trim()
              ? body.error
              : t('toasts.actionFailed');
          return { error: message };
        }
        const receipt =
          data && typeof data === 'object'
            ? (data as Partial<ReceiptReviewResponse>).receipt
            : null;
        if (!receipt || typeof receipt.id !== 'string') {
          return { error: t('toasts.actionFailed') };
        }
        return { receipt };
      } catch {
        return { error: t('toasts.networkError') };
      }
    },
    [t]
  );

  const openApprove = useCallback(
    (receipt: ReceiptListRow, opts?: { focusAmount?: boolean }) => {
      setApproveError(null);
      setApproveTarget({
        receipt,
        focusAmount: Boolean(opts?.focusAmount),
      });
    },
    []
  );

  const openReject = useCallback((receipt: ReceiptListRow) => {
    setRejectError(null);
    setRejectTarget(receipt);
  }, []);

  const closeApprove = useCallback(() => {
    if (approveSubmittingRef.current) return;
    setApproveTarget(null);
    setApproveError(null);
  }, []);

  const closeReject = useCallback(() => {
    if (rejectSubmittingRef.current) return;
    setRejectTarget(null);
    setRejectError(null);
  }, []);

  const clearApproveError = useCallback(() => setApproveError(null), []);
  const clearRejectError = useCallback(() => setRejectError(null), []);

  const submitApprove = useCallback(
    async (amountInput: string) => {
      const target = approveTarget;
      if (!target || approveSubmittingRef.current) return;
      const id = target.receipt.id;
      if (busyRef.current.has(id)) return;

      const amount = amountInput.trim();
      if (!amount) {
        setApproveError(t('dialogs.amountRequired'));
        return;
      }

      approveSubmittingRef.current = true;
      setApproveSubmitting(true);
      setApproveError(null);
      markBusy(id, true);

      const result = await postReview(id, { action: 'approve', amount });
      if (result.error || !result.receipt) {
        const message = result.error ?? t('toasts.actionFailed');
        if (mountedRef.current) setApproveError(message);
        toast.error(message);
      } else {
        onUpdated(result.receipt);
        toast.success(t('toasts.approved'));
        if (mountedRef.current) {
          setApproveTarget(null);
          setApproveError(null);
        }
      }

      approveSubmittingRef.current = false;
      if (mountedRef.current) setApproveSubmitting(false);
      markBusy(id, false);
    },
    [approveTarget, markBusy, onUpdated, postReview, t]
  );

  const submitReject = useCallback(
    async (reasonInput: string) => {
      const target = rejectTarget;
      if (!target || rejectSubmittingRef.current) return;
      const id = target.id;
      if (busyRef.current.has(id)) return;

      rejectSubmittingRef.current = true;
      setRejectSubmitting(true);
      setRejectError(null);
      markBusy(id, true);

      const reason = reasonInput.trim();
      const payload: ReceiptReviewPayload = reason
        ? { action: 'reject', reason }
        : { action: 'reject' };
      const result = await postReview(id, payload);
      if (result.error || !result.receipt) {
        const message = result.error ?? t('toasts.actionFailed');
        if (mountedRef.current) setRejectError(message);
        toast.error(message);
      } else {
        onUpdated(result.receipt);
        toast.success(t('toasts.rejected'));
        if (mountedRef.current) {
          setRejectTarget(null);
          setRejectError(null);
        }
      }

      rejectSubmittingRef.current = false;
      if (mountedRef.current) setRejectSubmitting(false);
      markBusy(id, false);
    },
    [markBusy, onUpdated, postReview, rejectTarget, t]
  );

  const retryCapi = useCallback(
    async (receipt: ReceiptListRow) => {
      const id = receipt.id;
      if (busyRef.current.has(id)) return;
      markBusy(id, true);
      try {
        const result = await postReview(id, { action: 'retry_capi' });
        if (result.error || !result.receipt) {
          toast.error(result.error ?? t('toasts.actionFailed'));
          return;
        }
        onUpdated(result.receipt);
        toast.success(t('toasts.retryScheduled'));
      } finally {
        markBusy(id, false);
      }
    },
    [markBusy, onUpdated, postReview, t]
  );

  return {
    busyIds,
    approveTarget,
    rejectTarget,
    approveSubmitting,
    rejectSubmitting,
    approveError,
    rejectError,
    openApprove,
    openReject,
    closeApprove,
    closeReject,
    clearApproveError,
    clearRejectError,
    submitApprove,
    submitReject,
    retryCapi,
  };
}
