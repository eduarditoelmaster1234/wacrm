'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

import { receiptAmountInputValue } from './receipt-meta';
import type { ReceiptReviewController } from './use-receipt-review';
import type { ReceiptListRow } from './types';

export function ReceiptReviewDialogs({
  controller,
}: {
  controller: ReceiptReviewController;
}) {
  const { approveTarget, rejectTarget } = controller;

  return (
    <>
      {approveTarget ? (
        <ApproveDialog
          key={`${approveTarget.receipt.id}:${
            approveTarget.focusAmount ? 'edit' : 'approve'
          }`}
          receipt={approveTarget.receipt}
          focusAmount={approveTarget.focusAmount}
          submitting={controller.approveSubmitting}
          error={controller.approveError}
          onClose={controller.closeApprove}
          onClearError={controller.clearApproveError}
          onSubmit={controller.submitApprove}
        />
      ) : null}
      {rejectTarget ? (
        <RejectDialog
          key={rejectTarget.id}
          submitting={controller.rejectSubmitting}
          error={controller.rejectError}
          onClose={controller.closeReject}
          onClearError={controller.clearRejectError}
          onSubmit={controller.submitReject}
        />
      ) : null}
    </>
  );
}

function ApproveDialog({
  receipt,
  focusAmount,
  submitting,
  error,
  onClose,
  onClearError,
  onSubmit,
}: {
  receipt: ReceiptListRow;
  focusAmount: boolean;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onClearError: () => void;
  onSubmit: (amount: string) => Promise<void>;
}) {
  const t = useTranslations('Receipts');
  const [amount, setAmount] = useState(() => receiptAmountInputValue(receipt));
  const currency = receipt.currency?.trim() || null;

  const handleSubmit = () => {
    if (submitting) return;
    void onSubmit(amount);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!submitting}>
        <DialogHeader>
          <DialogTitle>
            {focusAmount
              ? t('dialogs.approveWithAmountTitle')
              : t('dialogs.approveTitle')}
          </DialogTitle>
          <DialogDescription>
            {t('dialogs.approveDescription')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="receipt-approve-amount">
            {currency
              ? t('dialogs.amountLabel', { currency })
              : t('dialogs.amountLabelNoCurrency')}
          </Label>
          <Input
            id="receipt-approve-amount"
            name="amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              if (error) onClearError();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
              }
            }}
            disabled={submitting}
            aria-invalid={Boolean(error)}
            aria-describedby="receipt-approve-hint"
            autoFocus={focusAmount}
          />
          <p
            id="receipt-approve-hint"
            className="text-muted-foreground text-xs"
          >
            {t('dialogs.amountHint')}
          </p>
        </div>

        {error ? (
          <p
            role="alert"
            className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border px-3 py-2 text-xs"
          >
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
          >
            {t('dialogs.cancel')}
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={submitting}
            aria-busy={submitting}
          >
            {submitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : null}
            {submitting ? t('dialogs.approving') : t('dialogs.approveConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  submitting,
  error,
  onClose,
  onClearError,
  onSubmit,
}: {
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onClearError: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const t = useTranslations('Receipts');
  const [reason, setReason] = useState('');

  const handleSubmit = () => {
    if (submitting) return;
    void onSubmit(reason);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!submitting}>
        <DialogHeader>
          <DialogTitle>{t('dialogs.rejectTitle')}</DialogTitle>
          <DialogDescription>
            {t('dialogs.rejectDescription')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="receipt-reject-reason">
            {t('dialogs.reasonLabel')}
          </Label>
          <Textarea
            id="receipt-reject-reason"
            name="reason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) onClearError();
            }}
            placeholder={t('dialogs.reasonPlaceholder')}
            rows={3}
            maxLength={500}
            disabled={submitting}
            aria-invalid={Boolean(error)}
          />
        </div>

        {error ? (
          <p
            role="alert"
            className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border px-3 py-2 text-xs"
          >
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
          >
            {t('dialogs.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleSubmit}
            disabled={submitting}
            aria-busy={submitting}
          >
            {submitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : null}
            {submitting ? t('dialogs.rejecting') : t('dialogs.rejectConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
