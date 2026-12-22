import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RECEIPT_AI_MODELS,
  isReceiptAiProvider,
  resolveReceiptAiConfig,
} from './receipt-ai-config'
import { RECEIPT_AI_MODELS, recommendedReceiptAiModel } from './receipt-ai-models'
import { encrypt } from '@/lib/whatsapp/encryption'

describe('resolveReceiptAiConfig', () => {
  it('always resolves Anthropic and the fixed centralized model', () => {
    const resolved = resolveReceiptAiConfig({
      ai_provider: 'anthropic',
      ai_model: 'old-custom-model',
      ai_api_key_encrypted: encrypt('sk-ant-account-own-key'),
    })
    expect(resolved).toEqual({
      provider: 'anthropic',
      model: RECEIPT_AI_MODELS.anthropic.id,
      apiKey: 'sk-ant-account-own-key',
      isByok: true,
    })
    expect(resolved.model).toBe('claude-haiku-5-5')
    expect(recommendedReceiptAiModel()).toBe('claude-haiku-5-5')
    expect(DEFAULT_RECEIPT_AI_MODELS).toEqual({ anthropic: 'claude-haiku-5-5' })
  })

  it('accepts only anthropic as a receipt AI provider', () => {
    expect(isReceiptAiProvider('anthropic')).toBe(true)
    for (const legacy of ['gemini', 'openai', 'platform_default', null, undefined]) {
      expect(isReceiptAiProvider(legacy)).toBe(false)
      expect(() =>
        resolveReceiptAiConfig({
          ai_provider: legacy as string | null,
          ai_model: null,
          ai_api_key_encrypted: encrypt('legacy-key'),
        }),
      ).toThrowError(/Anthropic/i)
    }
  })

  it('never reuses a legacy provider key and never falls back to env keys', () => {
    expect(() =>
      resolveReceiptAiConfig({
        ai_provider: 'anthropic',
        ai_model: null,
        ai_api_key_encrypted: null,
      }),
    ).toThrowError(/API Key de Anthropic/i)
  })

  it('maps decrypt failure to a controlled invalid_key error', () => {
    expect(() =>
      resolveReceiptAiConfig({
        ai_provider: 'anthropic',
        ai_model: null,
        ai_api_key_encrypted: 'not-a-valid-ciphertext',
      }),
    ).toThrowError(/descifrar/i)
    expect(() =>
      resolveReceiptAiConfig({
        ai_provider: 'anthropic',
        ai_model: null,
        ai_api_key_encrypted: 'cipher',
      }, { decryptFn: () => '   ' }),
    ).toThrowError(/vacía/i)
  })

  it('allows an injected decrypt function for tests', () => {
    const resolved = resolveReceiptAiConfig(
      {
        ai_provider: 'anthropic',
        ai_model: null,
        ai_api_key_encrypted: 'cipher',
      },
      { decryptFn: () => '  sk-ant-test  ' },
    )
    expect(resolved).toMatchObject({
      provider: 'anthropic',
      model: RECEIPT_AI_MODELS.anthropic.id,
      apiKey: 'sk-ant-test',
      isByok: true,
    })
  })
})
