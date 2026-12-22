import type { ConfigAiProvider } from '@/lib/payments/types';
import {
  DEFAULT_RECEIPT_AI_MODELS,
  RECEIPT_AI_MODELS,
  RECEIPT_AI_PROVIDERS,
  receiptAiModelDisplayName,
} from '@/lib/payments/receipt-ai-models';

export {
  DEFAULT_RECEIPT_AI_MODELS,
  RECEIPT_AI_MODELS,
  RECEIPT_AI_PROVIDERS,
  receiptAiModelDisplayName,
};

/**
 * Client-safe metadata for the receipt-reader AI configuration.
 * Provider/model IDs come from the shared central module so frontend
 * and backend can never drift apart.
 */

export const RECEIPT_AI_DEFAULT_MODELS = DEFAULT_RECEIPT_AI_MODELS;

export type ReceiptAiProvider = ConfigAiProvider;

export type ReceiptAiReaderStatus = 'active' | 'paused' | 'unconfigured';

export interface ReceiptAiConfigSnapshot {
  configured: boolean;
  enabled: boolean;
  ai_provider: ConfigAiProvider | null;
  hasAiApiKey: boolean;
}

export interface ReceiptAiDraftInput {
  enabled: boolean;
  aiProvider: ConfigAiProvider | null;
  apiKeyInput: string;
  clearAiApiKey: boolean;
}

export interface ReceiptAiConfigPatch {
  enabled: boolean;
  ai_provider: ConfigAiProvider;
  ai_api_key?: string;
  clear_ai_api_key?: boolean;
}

export type ReceiptAiValidationIssue =
  | 'providerRequired'
  | 'apiKeyRequired'
  | 'apiKeyRequiredForProviderChange';

/**
 * True only when the saved row has a usable provider/key pairing.
 * Legacy rows without an explicit provider (the removed platform-owned
 * option) stay unconfigured until the account selects one of the three
 * BYOK providers and saves its API key.
 */
export function getReceiptAiReaderStatus(
  config: Pick<
    ReceiptAiConfigSnapshot,
    'configured' | 'enabled' | 'ai_provider' | 'hasAiApiKey'
  >
): ReceiptAiReaderStatus {
  const providerUsable = Boolean(config.ai_provider) && config.hasAiApiKey;
  if (!config.configured || !providerUsable) return 'unconfigured';
  return config.enabled ? 'active' : 'paused';
}

export function validateReceiptAiDraft(
  draft: ReceiptAiDraftInput,
  config: Pick<ReceiptAiConfigSnapshot, 'ai_provider' | 'hasAiApiKey'>
): ReceiptAiValidationIssue | null {
  if (!draft.aiProvider) return 'providerRequired';

  const newKey = draft.apiKeyInput.trim();
  if (draft.clearAiApiKey && !newKey) return null;

  if (!newKey) {
    if (!config.hasAiApiKey) return 'apiKeyRequired';
    if (config.ai_provider !== draft.aiProvider) {
      return 'apiKeyRequiredForProviderChange';
    }
  }
  return null;
}

/**
 * Build the smallest valid PUT /api/payments/capi-config payload for
 * the reader-AI fields. Never sends an empty key, never sends
 * `ai_api_key` together with `clear_ai_api_key`, never sends a model
 * identifier (the backend owns model selection), and never touches the
 * Meta/CAPI or approval fields. Removing the key pauses the reader so
 * it can never remain active without a valid provider credential.
 */
export function buildReceiptAiConfigPayload(
  draft: ReceiptAiDraftInput & { aiProvider: ConfigAiProvider }
): ReceiptAiConfigPatch {
  const newKey = draft.apiKeyInput.trim();
  const clearingKey = !newKey && draft.clearAiApiKey;
  const payload: ReceiptAiConfigPatch = {
    enabled: clearingKey ? false : draft.enabled,
    ai_provider: draft.aiProvider,
  };
  if (newKey) {
    payload.ai_api_key = newKey;
  } else if (draft.clearAiApiKey) {
    payload.clear_ai_api_key = true;
  }
  return payload;
}
