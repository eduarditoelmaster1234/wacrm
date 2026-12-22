import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RECEIPT_AI_MODELS,
  resolveReceiptAiConfig,
} from './receipt-ai-config'
import { encrypt } from '@/lib/whatsapp/encryption'

describe('resolveReceiptAiConfig', () => {
  it('uses decrypted BYOK with explicit provider and marks isByok', () => {
    const encrypted = encrypt('sk-account-own-key')
    const resolved = resolveReceiptAiConfig({
      ai_provider: 'openai',
      ai_model: 'custom-model',
      ai_api_key_encrypted: encrypted,
    })
    expect(resolved).toEqual({
      provider: 'openai',
      model: 'custom-model',
      apiKey: 'sk-account-own-key',
      isByok: true,
    })
  })

  it('uses the provider default model when ai_model is absent', () => {
    const resolved = resolveReceiptAiConfig({
      ai_provider: 'anthropic',
      ai_model: null,
      ai_api_key_encrypted: encrypt('byok-key'),
    })
    expect(resolved.model).toBe(DEFAULT_RECEIPT_AI_MODELS.anthropic)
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
