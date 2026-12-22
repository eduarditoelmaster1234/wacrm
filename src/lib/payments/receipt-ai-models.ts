import type { ConfigAiProvider } from './types';

/**
 * Single source of truth for the AI models used by the receipt reader.
 *
 * Client-safe: no server-only imports. The backend resolves the model
 * from this map and the UI only displays its human-friendly metadata.
 * To upgrade a provider model, change the ID here once.
 */
export interface ReceiptAiModelMetadata {
  /** Official provider API model ID. */
  id: string;
  /** Human-friendly name shown in the settings UI. */
  displayName: string;
}

export const RECEIPT_AI_MODELS: Record<ConfigAiProvider, ReceiptAiModelMetadata> =
  {
    gemini: {
      id: 'gemini-helium',
      displayName: 'Gemini Helium',
    },
    anthropic: {
      id: 'claude-haiku-5-5',
      displayName: 'Claude Haiku 5.5',
    },
    openai: {
      id: 'gpt-6-luna',
      displayName: 'GPT-6 Luna',
    },
  };

export const RECEIPT_AI_PROVIDERS: readonly ConfigAiProvider[] = [
  'gemini',
  'anthropic',
  'openai',
] as const;

export const DEFAULT_RECEIPT_AI_MODELS: Record<ConfigAiProvider, string> = {
  gemini: RECEIPT_AI_MODELS.gemini.id,
  anthropic: RECEIPT_AI_MODELS.anthropic.id,
  openai: RECEIPT_AI_MODELS.openai.id,
};

export function recommendedReceiptAiModel(
  provider: ConfigAiProvider
): string {
  return RECEIPT_AI_MODELS[provider].id;
}

export function receiptAiModelDisplayName(
  provider: ConfigAiProvider
): string {
  return RECEIPT_AI_MODELS[provider].displayName;
}
