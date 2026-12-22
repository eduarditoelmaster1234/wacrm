import type { ConfigAiProvider } from './types';

/**
 * Single source of truth for the AI model used by the receipt reader.
 *
 * Client-safe: no server-only imports. The backend always resolves the
 * Anthropic model from this module; the UI only displays its
 * human-friendly metadata. To upgrade the model, change the ID here once.
 */
export interface ReceiptAiModelMetadata {
  /** Official provider API model ID. */
  id: string;
  /** Human-friendly name shown in the settings UI. */
  displayName: string;
}

export const RECEIPT_AI_MODELS: Record<ConfigAiProvider, ReceiptAiModelMetadata> =
  {
    anthropic: {
      id: 'claude-haiku-5-5',
      displayName: 'Claude Haiku 5.5',
    },
  };

export const RECEIPT_AI_PROVIDERS: readonly ConfigAiProvider[] = [
  'anthropic',
] as const;

export const DEFAULT_RECEIPT_AI_MODELS: Record<ConfigAiProvider, string> = {
  anthropic: RECEIPT_AI_MODELS.anthropic.id,
};

export function recommendedReceiptAiModel(): string {
  return RECEIPT_AI_MODELS.anthropic.id;
}

export function receiptAiModelDisplayName(
  provider: ConfigAiProvider = 'anthropic'
): string {
  return RECEIPT_AI_MODELS[provider].displayName;
}
