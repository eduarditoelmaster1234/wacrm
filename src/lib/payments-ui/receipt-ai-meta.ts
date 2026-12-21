import type { ConfigAiProvider } from '@/lib/payments/types';

/**
 * Client-safe metadata for the receipt-reader AI configuration.
 *
 * Kept outside src/lib/payments/** because the server module that owns
 * the defaults imports the encryption helper and cannot be bundled
 * into client components. Values mirror DEFAULT_RECEIPT_AI_MODELS in
 * src/lib/payments/receipt-ai-config.ts.
 */
export const RECEIPT_AI_PROVIDERS: readonly ConfigAiProvider[] = [
  'platform_default',
  'gemini',
  'anthropic',
  'openai',
] as const;

export const RECEIPT_AI_DEFAULT_MODELS: Record<
  ConfigAiProvider,
  string | null
> = {
  platform_default: null,
  gemini: 'gemini-3.8-flash',
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
};

const KNOWN_DEFAULT_MODELS = new Set(
  Object.values(RECEIPT_AI_DEFAULT_MODELS).filter((model): model is string =>
    Boolean(model)
  )
);

export type ReceiptAiProvider = Exclude<ConfigAiProvider, 'platform_default'>;

export type ReceiptAiReaderStatus = 'active' | 'paused' | 'unconfigured';

export interface ReceiptAiConfigSnapshot {
  configured: boolean;
  enabled: boolean;
  ai_provider: ConfigAiProvider;
  ai_model: string | null;
  hasAiApiKey: boolean;
}

export interface ReceiptAiDraftInput {
  enabled: boolean;
  aiProvider: ConfigAiProvider;
  aiModel: string;
  apiKeyInput: string;
  clearAiApiKey: boolean;
}

export interface ReceiptAiConfigPatch {
  enabled: boolean;
  ai_provider: ConfigAiProvider;
  ai_model: string | null;
  ai_api_key?: string;
  clear_ai_api_key?: boolean;
}

export type ReceiptAiValidationIssue =
  | 'apiKeyRequired'
  | 'apiKeyRequiredForProviderChange'
  | 'storedKeyMustBeRemovedForPlatform';

export function isExplicitAiProvider(
  provider: ConfigAiProvider
): provider is ReceiptAiProvider {
  return provider !== 'platform_default';
}

/**
 * True only when the saved row has a usable provider/key pairing.
 *
 * The backend rejects a BYOK key combined with `platform_default` at
 * processing time (`resolveReceiptAiConfig` requires an explicit
 * provider for BYOK), so that legacy/inconsistent state is treated as
 * not configured until the UI resolves it.
 */
export function getReceiptAiReaderStatus(
  config: Pick<
    ReceiptAiConfigSnapshot,
    'configured' | 'enabled' | 'ai_provider' | 'hasAiApiKey'
  >
): ReceiptAiReaderStatus {
  const providerUsable =
    config.ai_provider === 'platform_default'
      ? !config.hasAiApiKey
      : config.hasAiApiKey;
  if (!config.configured || !providerUsable) return 'unconfigured';
  return config.enabled ? 'active' : 'paused';
}

export function isCustomAiModel(model: string): boolean {
  const trimmed = model.trim();
  return trimmed !== '' && !KNOWN_DEFAULT_MODELS.has(trimmed);
}

export function suggestedModelsForProvider(
  provider: ConfigAiProvider
): string[] {
  const model = RECEIPT_AI_DEFAULT_MODELS[provider];
  return model ? [model] : [];
}

/**
 * Pick the suggested model for the newly selected provider while
 * preserving a custom identifier typed by the user. Empty or known
 * default values follow the provider default; custom strings stay put.
 */
export function resolveModelOnProviderChange(
  currentModel: string,
  nextProvider: ConfigAiProvider
): string {
  const trimmed = currentModel.trim();
  if (trimmed !== '' && !KNOWN_DEFAULT_MODELS.has(trimmed)) {
    return currentModel;
  }
  return RECEIPT_AI_DEFAULT_MODELS[nextProvider] ?? '';
}

export function validateReceiptAiDraft(
  draft: ReceiptAiDraftInput,
  config: Pick<ReceiptAiConfigSnapshot, 'ai_provider' | 'hasAiApiKey'>
): ReceiptAiValidationIssue | null {
  const newKey = draft.apiKeyInput.trim();
  const storedKeyRemains = config.hasAiApiKey && !draft.clearAiApiKey;

  if (draft.aiProvider === 'platform_default') {
    if (storedKeyRemains) return 'storedKeyMustBeRemovedForPlatform';
    return null;
  }

  if (!newKey) {
    if (draft.clearAiApiKey || !config.hasAiApiKey) return 'apiKeyRequired';
    if (config.ai_provider !== draft.aiProvider) {
      return 'apiKeyRequiredForProviderChange';
    }
  }
  return null;
}

/**
 * Build the smallest valid PUT /api/payments/capi-config payload for
 * the reader-AI fields. Never sends an empty key, never sends
 * `ai_api_key` together with `clear_ai_api_key`, and never touches the
 * Meta/CAPI or approval fields.
 */
export function buildReceiptAiConfigPayload(
  draft: ReceiptAiDraftInput
): ReceiptAiConfigPatch {
  const payload: ReceiptAiConfigPatch = {
    enabled: draft.enabled,
    ai_provider: draft.aiProvider,
    ai_model: draft.aiModel.trim() || null,
  };
  const newKey = draft.apiKeyInput.trim();
  if (isExplicitAiProvider(draft.aiProvider) && newKey) {
    payload.ai_api_key = newKey;
  } else if (draft.clearAiApiKey) {
    payload.clear_ai_api_key = true;
  }
  return payload;
}
