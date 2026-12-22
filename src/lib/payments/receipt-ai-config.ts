import { ReceiptVisionError, type ReceiptAiProvider } from './receipt-vision'
import { recommendedReceiptAiModel } from './receipt-ai-models'

export { DEFAULT_RECEIPT_AI_MODELS } from './receipt-ai-models'

/**
 * Legacy per-account AI fields that may still exist on old rows.
 * They are intentionally ignored: the receipt reader always uses the
 * global server-managed `ANTHROPIC_API_KEY`.
 */
export interface ReceiptAiConfigInput {
  ai_provider?: string | null
  ai_model?: string | null
  ai_api_key_encrypted?: string | null
}

export interface ResolvedReceiptAiConfig {
  provider: ReceiptAiProvider
  model: string
  apiKey: string
  /** The key is managed by the deployment owner via env, not by the account. */
  isByok: false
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
 * Resolve the provider/model/key used by the receipt reader.
 *
 * Anthropic is the only supported provider and the model is fixed in
 * backend code. The API key is read exclusively from the server
 * environment (`ANTHROPIC_API_KEY`); legacy per-account `ai_provider`,
 * `ai_model` and encrypted key columns are ignored and never reused.
 */
export function resolveReceiptAiConfig(
  opts: { env?: EnvLike } = {},
): ResolvedReceiptAiConfig {
  const env = opts.env ?? process.env
  const apiKey =
    typeof env.ANTHROPIC_API_KEY === 'string'
      ? env.ANTHROPIC_API_KEY.trim()
      : ''

  if (!apiKey) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      'El servicio de análisis de comprobantes no está configurado en el servidor.',
      { status: 503, retryable: false },
    )
  }

  return {
    provider: 'anthropic',
    model: recommendedReceiptAiModel(),
    apiKey,
    isByok: false,
  }
}
