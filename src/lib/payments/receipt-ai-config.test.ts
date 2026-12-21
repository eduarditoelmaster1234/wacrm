import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RECEIPT_AI_MODELS,
  resolveReceiptAiConfig,
} from './receipt-ai-config'
import { encrypt } from '@/lib/whatsapp/encryption'

describe('resolveReceiptAiConfig', () => {
  it('uses decrypted BYOK with explicit provider and marks isByok', () => {
    const encrypted = encrypt('sk-account-own-key')
    const resolved = resolveReceiptAiConfig(
      {
        ai_provider: 'openai',
        ai_model: 'custom-model',
        ai_api_key_encrypted: encrypted,
      },
      { env: { OPENAI_API_KEY: 'platform-key' } },
    )
    expect(resolved).toEqual({
      provider: 'openai',
      model: 'custom-model',
      apiKey: 'sk-account-own-key',
      isByok: true,
    })
  })

  it('uses the provider default model when ai_model is absent', () => {
    const resolved = resolveReceiptAiConfig(
      {
        ai_provider: 'anthropic',
        ai_model: null,
        ai_api_key_encrypted: encrypt('byok-key'),
      },
      { env: {} },
    )
    expect(resolved.model).toBe(DEFAULT_RECEIPT_AI_MODELS.anthropic)
  })

  it('rejects BYOK with platform_default as ambiguous', () => {
    expect(() =>
      resolveReceiptAiConfig(
        {
          ai_provider: 'platform_default',
          ai_model: null,
          ai_api_key_encrypted: encrypt('byok-key'),
        },
        { env: { GEMINI_API_KEY: 'master' } },
      ),
    ).toThrowError(/proveedor explícito/i)
  })

  it('maps decrypt failure to a controlled invalid_key error', () => {
    expect(() =>
      resolveReceiptAiConfig(
        {
          ai_provider: 'gemini',
          ai_model: null,
          ai_api_key_encrypted: 'not-a-valid-ciphertext',
        },
        { env: {} },
      ),
    ).toThrowError(/descifrar/i)
  })

  it('picks the first platform provider with a master key for platform_default', () => {
    const resolved = resolveReceiptAiConfig(
      {
        ai_provider: 'platform_default',
        ai_model: null,
        ai_api_key_encrypted: null,
      },
      {
        env: {
          GEMINI_API_KEY: '',
          ANTHROPIC_API_KEY: 'anthropic-master',
          OPENAI_API_KEY: 'openai-master',
        },
      },
    )
    expect(resolved).toMatchObject({
      provider: 'anthropic',
      apiKey: 'anthropic-master',
      isByok: false,
      model: DEFAULT_RECEIPT_AI_MODELS.anthropic,
    })
  })

  it('returns provider_not_configured when the selected master key is missing', () => {
    expect(() =>
      resolveReceiptAiConfig(
        {
          ai_provider: 'openai',
          ai_model: null,
          ai_api_key_encrypted: null,
        },
        { env: { GEMINI_API_KEY: 'gemini-master' } },
      ),
    ).toThrowError(/OPENAI_API_KEY/)
  })

  it('returns provider_not_configured when no platform key exists', () => {
    expect(() =>
      resolveReceiptAiConfig(
        {
          ai_provider: 'platform_default',
          ai_model: null,
          ai_api_key_encrypted: null,
        },
        { env: {} },
      ),
    ).toThrowError(/No hay proveedor/i)
  })
})
