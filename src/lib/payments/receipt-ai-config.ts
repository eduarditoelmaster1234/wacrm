import { decrypt } from '@/lib/whatsapp/encryption'
import { ReceiptVisionError, type ReceiptAiProvider } from './receipt-vision'
import { recommendedReceiptAiModel } from './receipt-ai-models'

export { DEFAULT_RECEIPT_AI_MODELS } from './receipt-ai-models'

export interface ReceiptAiConfigInput {
  ai_provider: string | null
  /** Ignored for resolution; old/custom stored values never override the fixed model. */
  ai_model?: string | null
  ai_api_key_encrypted: string | null
}

export interface ResolvedReceiptAiConfig {
  provider: ReceiptAiProvider
  model: string
  apiKey: string
  /** Kept for callers/tests: every resolved config uses the account's own key. */
  isByok: true
}

export function isReceiptAiProvider(value: unknown): value is ReceiptAiProvider {
  return value === 'anthropic'
}

type EnvLike = Record<string, string | undefined>

export function getReceiptAiTimeoutMs(env: EnvLike = process.env): number {
  const raw = env.PAYMENTS_AI_TIMEOUT_MS ?? env.AI_REQUEST_TIMEOUT_MS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return 30_000
  return Math.min(Math.max(Math.floor(parsed), 1000), 120_000)
}

/**
 * Resolve which provider/model/key to use for an account.
 *
 * Anthropic is the only supported provider and every account must store
 * its own encrypted Anthropic API key. Legacy rows persisted with
 * `gemini`, `openai`, `platform_default` or no provider fail with a
 * controlled `provider_not_configured` error and never reuse old keys
 * or fall back to server env keys. The model is always the fixed
 * centralized Anthropic model; stored/custom `ai_model` values are
 * ignored for backwards compatibility.
 */
export function resolveReceiptAiConfig(
  input: ReceiptAiConfigInput,
  opts: {
    decryptFn?: (value: string) => string
  } = {},
): ResolvedReceiptAiConfig {
  const decryptFn = opts.decryptFn ?? decrypt

  if (!isReceiptAiProvider(input.ai_provider)) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      'Configurá tu API Key de Anthropic para el lector de comprobantes.',
      { status: 400, retryable: false },
    )
  }

  if (!input.ai_api_key_encrypted) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      'Falta configurar la API Key de Anthropic para el lector de comprobantes.',
      { status: 400, retryable: false },
    )
  }

  let apiKey: string
  try {
    apiKey = decryptFn(input.ai_api_key_encrypted)
  } catch {
    throw new ReceiptVisionError(
      'invalid_key',
      'La clave de IA guardada no se pudo descifrar. Volvé a cargarla.',
      { status: 400, retryable: false },
    )
  }
  if (!apiKey.trim()) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      'La clave de IA guardada está vacía.',
      { status: 400, retryable: false },
    )
  }

  return {
    provider: 'anthropic',
    model: recommendedReceiptAiModel(),
    apiKey: apiKey.trim(),
    isByok: true,
  }
}
