import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RECEIPT_AI_MODELS,
  isReceiptAiProvider,
  resolveReceiptAiConfig,
} from './receipt-ai-config'
import { RECEIPT_AI_MODELS, recommendedReceiptAiModel } from './receipt-ai-models'

describe('resolveReceiptAiConfig', () => {
  it('reads the server-managed ANTHROPIC_API_KEY and fixes the model', () => {
    const resolved = resolveReceiptAiConfig({
      env: { ANTHROPIC_API_KEY: '  sk-ant-server-key  ' },
    })
    expect(resolved).toEqual({
      provider: 'anthropic',
      model: RECEIPT_AI_MODELS.anthropic.id,
      apiKey: 'sk-ant-server-key',
      isByok: false,
    })
    expect(resolved.model).toBe('claude-haiku-5-5')
    expect(recommendedReceiptAiModel()).toBe('claude-haiku-5-5')
    expect(DEFAULT_RECEIPT_AI_MODELS).toEqual({ anthropic: 'claude-haiku-5-5' })
  })

  it('fails in a controlled way when the server env key is missing or blank', () => {
    for (const env of [{}, { ANTHROPIC_API_KEY: '' }, { ANTHROPIC_API_KEY: '   ' }]) {
      expect(() => resolveReceiptAiConfig({ env })).toThrowError(
        /servicio de análisis de comprobantes/i,
      )
    }
    expect(() => resolveReceiptAiConfig({ env: {} })).toThrowError(/servidor/i)
  })

  it('recognizes Anthropic as the only receipt AI provider', () => {
    expect(isReceiptAiProvider('anthropic')).toBe(true)
    for (const value of ['gemini', 'openai', 'platform_default', null, undefined]) {
      expect(isReceiptAiProvider(value)).toBe(false)
    }
  })
})
