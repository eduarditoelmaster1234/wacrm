import type { CapiConfig } from '@/components/payments/types';

export type ReceiptReaderUsageState =
  | 'normal'
  | 'near_limit'
  | 'limit_reached';

export interface ReceiptReaderUsage {
  used: number;
  limit: number;
  percent: number;
  remaining: number;
  state: ReceiptReaderUsageState;
}

/** True only when both Meta CAPI and Anthropic credentials are usable. */
export function isReceiptReaderReady(
  config: Pick<CapiConfig, 'dataset_id' | 'hasAccessToken' | 'hasAiApiKey'>
): boolean {
  return Boolean(config.dataset_id && config.hasAccessToken && config.hasAiApiKey);
}

/**
 * Derive the monthly receipt-reader usage from the backend-provided
 * values. Never invents local counters.
 */
export function getReceiptReaderUsage(
  config: Pick<CapiConfig, 'receipts_used_this_month' | 'monthly_receipt_limit'>
): ReceiptReaderUsage {
  const rawUsed = Number(config.receipts_used_this_month);
  const rawLimit = Number(config.monthly_receipt_limit);
  const used = Number.isFinite(rawUsed) && rawUsed > 0 ? Math.floor(rawUsed) : 0;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 0;
  const percent =
    limit > 0 ? Math.min(100, Math.max(0, Math.round((used / limit) * 100))) : 0;
  const remaining = Math.max(0, limit - used);
  const state: ReceiptReaderUsageState =
    limit > 0 && used >= limit
      ? 'limit_reached'
      : percent >= 80
        ? 'near_limit'
        : 'normal';
  return { used, limit, percent, remaining, state };
}
