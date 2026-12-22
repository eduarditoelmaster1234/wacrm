import { decrypt } from '@/lib/whatsapp/encryption'
import { ReceiptVisionError, type ReceiptAiProvider } from './receipt-vision'
import { recommendedReceiptAiModel } from './receipt-ai-models'

export { DEFAULT_RECEIPT_AI_MODELS } from './receipt-ai-models'

export interface ReceiptAiConfigInput {
  ai_provider: string | null
  /** Ignored for resolution; old/custom stored values never override the recommended model. */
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
  return value === 'gemini' || value === 'anthropic' || value === 'openai'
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
 * Every account must configure one explicit provider (gemini/anthropic/openai)
 * and its own encrypted API key. Legacy rows using the removed platform-owned
 * provider fail with a controlled `provider_not_configured` error and never
 * fall back to server env keys. The model is always the centralized
 * recommendation for the selected provider; stored/custom `ai_model` values
 * are ignored for backwards compatibility.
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
      'Elegí un proveedor de IA (Gemini, Anthropic u OpenAI) y configurá tu API Key.',
      { status: 400, retryable: false },
    )
  }

  if (!input.ai_api_key_encrypted) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      'Falta configurar la API Key del proveedor de IA para el lector de comprobantes.',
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
    provider: input.ai_provider,
    model: recommendedReceiptAiModel(input.ai_provider),
    apiKey: apiKey.trim(),
    isByok: true,
  }
}
