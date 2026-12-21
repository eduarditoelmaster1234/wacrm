import { decrypt } from '@/lib/whatsapp/encryption'
import { ReceiptVisionError, type ReceiptAiProvider } from './receipt-vision'

// Current documented stable model IDs (verified against provider docs
// at implementation time). Accounts can override via `ai_model`.
export const DEFAULT_RECEIPT_AI_MODELS: Record<ReceiptAiProvider, string> = {
  gemini: 'gemini-3.8-flash',
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
}

export const PLATFORM_AI_KEY_ENV: Record<ReceiptAiProvider, string> = {
  gemini: 'GEMINI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
}

export const PLATFORM_PROVIDER_PRIORITY: readonly ReceiptAiProvider[] = [
  'gemini',
  'anthropic',
  'openai',
] as const

export interface ReceiptAiConfigInput {
  ai_provider: string
  ai_model: string | null
  ai_api_key_encrypted: string | null
}

export interface ResolvedReceiptAiConfig {
  provider: ReceiptAiProvider
  model: string
  apiKey: string
  /** True when the account supplied its own key; platform quota is NOT consumed. */
  isByok: boolean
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
 * - BYOK (`ai_api_key_encrypted` present) requires an explicit provider
 *   (gemini/anthropic/openai). The key is decrypted server-side and the
 *   platform quota is never touched.
 * - Without a BYOK key, the selected provider (or first platform provider
 *   with an env key when `platform_default`) uses the master env key.
 * - Missing key/model -> typed `provider_not_configured` error; never
 *   falls back to another provider's key silently.
 */
export function resolveReceiptAiConfig(
  input: ReceiptAiConfigInput,
  opts: {
    env?: EnvLike
    decryptFn?: (value: string) => string
  } = {},
): ResolvedReceiptAiConfig {
  const env = opts.env ?? process.env
  const decryptFn = opts.decryptFn ?? decrypt
  const configuredProvider = input.ai_provider

  if (
    configuredProvider !== 'platform_default' &&
    !isReceiptAiProvider(configuredProvider)
  ) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      `Proveedor de IA no soportado: ${configuredProvider}`,
      { status: 400, retryable: false },
    )
  }

  const explicitModel = input.ai_model?.trim() || null

  if (input.ai_api_key_encrypted) {
    if (!isReceiptAiProvider(configuredProvider)) {
      throw new ReceiptVisionError(
        'provider_not_configured',
        'Una clave BYOK requiere un proveedor explícito (gemini, anthropic u openai).',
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
      provider: configuredProvider,
      model: explicitModel || DEFAULT_RECEIPT_AI_MODELS[configuredProvider],
      apiKey: apiKey.trim(),
      isByok: true,
    }
  }

  let provider: ReceiptAiProvider | null = null
  if (isReceiptAiProvider(configuredProvider)) {
    provider = configuredProvider
  } else {
    provider =
      PLATFORM_PROVIDER_PRIORITY.find((candidate) =>
        Boolean(env[PLATFORM_AI_KEY_ENV[candidate]]?.trim()),
      ) ?? null
  }

  if (!provider) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      'No hay proveedor de IA configurado para la plataforma.',
      { status: 400, retryable: false },
    )
  }

  const apiKey = env[PLATFORM_AI_KEY_ENV[provider]]?.trim() ?? ''
  if (!apiKey) {
    throw new ReceiptVisionError(
      'provider_not_configured',
      `Falta configurar la clave maestra ${PLATFORM_AI_KEY_ENV[provider]}.`,
      { status: 400, retryable: false },
    )
  }

  return {
    provider,
    model: explicitModel || DEFAULT_RECEIPT_AI_MODELS[provider],
    apiKey,
    isByok: false,
  }
}
