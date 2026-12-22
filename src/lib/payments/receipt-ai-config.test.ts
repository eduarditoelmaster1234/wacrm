import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RECEIPT_AI_MODELS,
  resolveReceiptAiConfig,
} from './receipt-ai-config'
import { RECEIPT_AI_MODELS } from './receipt-ai-models'
import { encrypt } from '@/lib/whatsapp/encryption'

describe('resolveReceiptAiConfig', () => {
  it('uses the centralized recommended model and ignores legacy stored overrides', () => {
    const encrypted = encrypt('sk-account-own-key')
    const resolved = resolveReceiptAiConfig({
      ai_provider: 'openai',
      ai_model: 'old-custom-model',
      ai_api_key_encrypted: encrypted,
    })
    expect(resolved).toEqual({
      provider: 'openai',
      model: RECEIPT_AI_MODELS.openai.id,
      apiKey: 'sk-account-own-key',
      isByok: true,
    })
    expect(resolved.model).toBe('gpt-6-luna')
  })

  it('uses the recommended model for every supported provider', () => {
    expect(DEFAULT_RECEIPT_AI_MODELS).toEqual({
      gemini: 'gemini-helium',
      anthropic: 'claude-haiku-5-5',
      openai: 'gpt-6-luna',
    })
    for (const provider of ['gemini', 'anthropic', 'openai'] as const) {
      const resolved = resolveReceiptAiConfig({
        ai_provider: provider,
        ai_model: 'stale-model-id',
        ai_api_key_encrypted: encrypt(`key-${provider}`),
      })
      expect(resolved.model).toBe(DEFAULT_RECEIPT_AI_MODELS[provider])
      expect(resolved.model).toBe(RECEIPT_AI_MODELS[provider].id)
    }
  })

  it('rejects the removed platform_default provider even if it has a stored key', () => {
    expect(() =>
      resolveReceiptAiConfig({
        ai_provider: 'platform_default',
        ai_model: null,
        ai_api_key_encrypted: encrypt('byok-key'),
      }),
    ).toThrowError(/proveedor de IA/i)
  })

  it('rejects missing provider or missing API key without env fallback', () => {
    expect(() =>
      resolveReceiptAiConfig({
        ai_provider: 'openai',
        ai_model: null,
        ai_api_key_encrypted: null,
      }),
    ).toThrowError(/API Key/i)
    expect(() =>
      resolveReceiptAiConfig({
        ai_provider: null,
        ai_model: null,
        ai_api_key_encrypted: encrypt('byok-key'),
      }),
    ).toThrowError(/proveedor de IA/i)
  })

  it('maps decrypt failure to a controlled invalid_key error', () => {
    expect(() =>
      resolveReceiptAiConfig({
        ai_provider: 'gemini',
        ai_model: null,
        ai_api_key_encrypted: 'not-a-valid-ciphertext',
      }),
    ).toThrowError(/descifrar/i)
  })

  it('allows an injected decrypt function for tests', () => {
    const resolved = resolveReceiptAiConfig(
      {
        ai_provider: 'gemini',
        ai_model: null,
        ai_api_key_encrypted: 'cipher',
      },
      { decryptFn: () => '  gemini-key  ' },
    )
    expect(resolved).toMatchObject({
      provider: 'gemini',
      model: DEFAULT_RECEIPT_AI_MODELS.gemini,
      apiKey: 'gemini-key',
      isByok: true,
    })
  })
})
