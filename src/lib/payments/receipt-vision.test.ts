import { describe, expect, it, vi } from 'vitest'
import {
  RECEIPT_MAX_BYTES,
  ReceiptVisionError,
  analyzeReceiptDocument,
  isReceiptCandidate,
  normalizeAmountValue,
  normalizeCurrency,
  normalizePaymentIdentifier,
  parseReceiptDateTime,
  validateReceiptFile,
  buildReceiptExtraction,
  receiptVisionResponseSchema,
} from './receipt-vision'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
])
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x10, 0, 0, 0]),
  Buffer.from('WEBP'),
  Buffer.from([0x56, 0x50, 0x38, 0x20]),
])
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'latin1')

function validRaw(overrides: Record<string, unknown> = {}) {
  return {
    is_receipt: true,
    amount: 12345.67,
    currency: 'ARS',
    sender_name: 'Juan Perez',
    sender_cuit: '20-12345678-9',
    receiver_name: 'Casino Demo',
    receiver_alias_or_cbu: 'casino.demo',
    operation_id: 'OP-123456',
    wallet_or_bank: 'Mercado Pago',
    receipt_datetime: '2026-12-20T15:30:00-03:00',
    field_status: {
      amount: 'identified',
      currency: 'identified',
      sender_name: 'identified',
      sender_cuit: 'identified',
      receiver_name: 'identified',
      receiver_alias_or_cbu: 'identified',
      operation_id: 'identified',
      wallet_or_bank: 'identified',
      receipt_datetime: 'identified',
    },
    visual_tampering_flags: [],
    confidence_score: 0.95,
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function geminiSuccess(raw: unknown) {
  return jsonResponse({
    candidates: [{ content: { parts: [{ text: JSON.stringify(raw) }] } }],
  })
}

function anthropicSuccess(raw: unknown) {
  return jsonResponse({
    content: [
      {
        type: 'tool_use',
        name: 'record_receipt_analysis',
        input: raw,
      },
    ],
  })
}

function openaiSuccess(raw: unknown) {
  return jsonResponse({
    status: 'completed',
    output_text: JSON.stringify(raw),
  })
}

describe('validateReceiptFile', () => {
  it('accepts JPEG, PNG, WebP and a structurally valid PDF by magic bytes', () => {
    expect(validateReceiptFile(JPEG, 'image/jpeg')).toEqual({
      mimeType: 'image/jpeg',
      sizeBytes: JPEG.length,
    })
    expect(validateReceiptFile(PNG, 'image/png').mimeType).toBe('image/png')
    expect(validateReceiptFile(WEBP, 'image/webp').mimeType).toBe('image/webp')
    expect(validateReceiptFile(PDF, 'application/pdf').mimeType).toBe('application/pdf')
  })

  it('normalizes image/jpg to image/jpeg', () => {
    expect(validateReceiptFile(JPEG, 'image/jpg').mimeType).toBe('image/jpeg')
  })

  it('rejects unsupported magic bytes even when MIME says PDF', () => {
    expect(() =>
      validateReceiptFile(Buffer.from('<html>not a pdf</html>'), 'application/pdf'),
    ).toThrowError(ReceiptVisionError)
  })

  it('rejects a PDF missing %%EOF', () => {
    expect(() =>
      validateReceiptFile(Buffer.from('%PDF-1.4 truncated'), 'application/pdf'),
    ).toThrow(/estructura/i)
  })

  it('rejects a declared MIME that contradicts the actual bytes', () => {
    expect(() => validateReceiptFile(JPEG, 'image/png')).toThrow(/declarado/i)
  })

  it('rejects empty and oversized files', () => {
    expect(() => validateReceiptFile(Buffer.alloc(0))).toThrow(/vacío/i)
    const oversized = Buffer.concat([JPEG, Buffer.alloc(RECEIPT_MAX_BYTES)])
    expect(() => validateReceiptFile(oversized)).toThrow(/límite/i)
  })
})

describe('normalization helpers', () => {
  it('normalizes Argentine and international amount formats', () => {
    expect(normalizeAmountValue('1.234,56')).toBe(1234.56)
    expect(normalizeAmountValue('$ 15.000')).toBe(15000)
    expect(normalizeAmountValue('1,234.56')).toBe(1234.56)
    expect(normalizeAmountValue('1234,5')).toBe(1234.5)
    expect(normalizeAmountValue('0,75')).toBe(0.75)
    expect(normalizeAmountValue(99.999)).toBe(100)
    expect(normalizeAmountValue('not-a-number')).toBeNull()
  })

  it('parses Argentine dates as DD/MM and anchors them to -03:00', () => {
    expect(parseReceiptDateTime('20/12/2026 15:30')).toBe('2026-12-20T18:30:00.000Z')
    expect(parseReceiptDateTime('2026-12-20T15:30:00-03:00')).toBe(
      '2026-12-20T18:30:00.000Z',
    )
    expect(parseReceiptDateTime('2026-12-20 15:30')).toBe(
      '2026-12-20T18:30:00.000Z',
    )
    // US-style 12/20/2026 is rejected rather than silently swapped.
    expect(parseReceiptDateTime('12/20/2026 15:30')).toBeNull()
    expect(parseReceiptDateTime('31/02/2026')).toBeNull()
    expect(parseReceiptDateTime(null)).toBeNull()
  })

  it('validates ISO 4217 currencies', () => {
    expect(normalizeCurrency('ars')).toBe('ARS')
    expect(normalizeCurrency('USD')).toBe('USD')
    expect(normalizeCurrency('dollars')).toBeNull()
    expect(normalizeCurrency('ZZZ')).toBeNull()
  })

  it('normalizes aliases and CBU/CVU without fuzzy matching', () => {
    expect(normalizePaymentIdentifier(' @Casino.Demo ')).toBe('alias:casino.demo')
    expect(normalizePaymentIdentifier('0000003100010000001234')).toBe(
      'digits:0000003100010000001234',
    )
    expect(normalizePaymentIdentifier('00000031 00010000001234')).toBe(
      'digits:0000003100010000001234',
    )
    expect(normalizePaymentIdentifier('otro.alias')).not.toBe(
      normalizePaymentIdentifier('casino.demo'),
    )
  })

  it('checks receipt candidate compatibility', () => {
    expect(isReceiptCandidate({ messageType: 'image', mimeType: 'image/jpeg' })).toBe(true)
    expect(isReceiptCandidate({ messageType: 'image', mimeType: 'image/gif' })).toBe(false)
    expect(
      isReceiptCandidate({
        messageType: 'document',
        mimeType: 'application/pdf',
        fileName: 'comprobante.pdf',
      }),
    ).toBe(true)
    expect(
      isReceiptCandidate({
        messageType: 'document',
        mimeType: 'application/pdf',
        fileName: 'comprobante.exe',
      }),
    ).toBe(false)
    expect(
      isReceiptCandidate({
        messageType: 'document',
        mimeType: 'application/msword',
        fileName: 'contrato.doc',
      }),
    ).toBe(false)
  })
})

describe('analyzeReceiptDocument — Gemini', () => {
  it('extracts valid data, normalizes amount/date/currency and sends a structured request', async () => {
    const raw = validRaw({
      amount: '1.234,56',
      currency: 'ars',
      receipt_datetime: '20/12/2026 15:30',
    })
    const fetchMock = vi.fn(async () => geminiSuccess(raw))
    const result = await analyzeReceiptDocument({
      buffer: JPEG,
      mimeType: 'image/jpeg',
      provider: 'gemini',
      model: 'gemini-custom',
      apiKey: 'gemini-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.extraction).toMatchObject({
      isReceipt: true,
      amount: 1234.56,
      currency: 'ARS',
      receiverAliasOrCbu: 'casino.demo',
      operationId: 'OP-123456',
      receiptDatetime: '2026-12-20T18:30:00.000Z',
      confidenceScore: 0.95,
    })
    expect(result.extraction.visualTamperingFlags).toEqual([])
    expect(result.rawResponse).toEqual(raw)

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('gemini-custom:generateContent')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-key')
    const body = JSON.parse(String(init.body))
    expect(body.contents[0].parts[0].inlineData.mimeType).toBe('image/jpeg')
    expect(body.contents[0].parts[0].inlineData.data).toBe(JPEG.toString('base64'))
    expect(body.generationConfig.responseMimeType).toBe('application/json')
    expect(body.generationConfig.responseSchema).toBeTruthy()
    expect(body.systemInstruction.parts[0].text).toMatch(/DATOS NO CONFIABLES/i)
  })

  it('handles PDF inlineData', async () => {
    const fetchMock = vi.fn(async () => geminiSuccess(validRaw()))
    await analyzeReceiptDocument({
      buffer: PDF,
      mimeType: 'application/pdf',
      provider: 'gemini',
      model: 'gemini-helium',
      apiKey: 'k',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body.contents[0].parts[0].inlineData.mimeType).toBe('application/pdf')
  })
})

describe('analyzeReceiptDocument — Anthropic', () => {
  it('uses tool_use structured output with image and PDF blocks', async () => {
    const fetchMock = vi.fn(async () => anthropicSuccess(validRaw()))
    const result = await analyzeReceiptDocument({
      buffer: PNG,
      mimeType: 'image/png',
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      apiKey: 'anthropic-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.extraction.amount).toBe(12345.67)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('anthropic-key')
    const body = JSON.parse(String(init.body))
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'record_receipt_analysis' })
    expect(body.messages[0].content[0]).toMatchObject({
      type: 'image',
      source: { media_type: 'image/png', type: 'base64' },
    })

    const pdfFetch = vi.fn(async () => anthropicSuccess(validRaw()))
    await analyzeReceiptDocument({
      buffer: PDF,
      mimeType: 'application/pdf',
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      apiKey: 'k',
      fetchImpl: pdfFetch as unknown as typeof fetch,
    })
    const pdfBody = JSON.parse(
      String((pdfFetch.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(pdfBody.messages[0].content[0]).toMatchObject({
      type: 'document',
      source: { media_type: 'application/pdf', type: 'base64' },
    })
  })
})

describe('analyzeReceiptDocument — OpenAI', () => {
  it('uses the Responses API with json_schema structured output', async () => {
    const fetchMock = vi.fn(async () => openaiSuccess(validRaw()))
    const result = await analyzeReceiptDocument({
      buffer: JPEG,
      mimeType: 'image/jpeg',
      provider: 'openai',
      model: 'gpt-6-luna',
      apiKey: 'openai-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.extraction.isReceipt).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.openai.com/v1/responses')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer openai-key')
    const body = JSON.parse(String(init.body))
    expect(body.model).toBe('gpt-6-luna')
    expect(body.text.format).toMatchObject({
      type: 'json_schema',
      name: 'receipt_extraction',
      strict: true,
    })
    expect(body.input[1].content[0]).toMatchObject({ type: 'input_image' })
  })

  it('uses input_file for PDFs and parses output content arrays', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: JSON.stringify(validRaw()) }],
          },
        ],
      }),
    )
    await analyzeReceiptDocument({
      buffer: PDF,
      mimeType: 'application/pdf',
      provider: 'openai',
      model: 'gpt-6-luna',
      apiKey: 'k',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body.input[1].content[0]).toMatchObject({
      type: 'input_file',
      filename: 'receipt.pdf',
    })
  })
})

describe('analyzeReceiptDocument — errors & data quality', () => {
  const base = {
    buffer: JPEG,
    mimeType: 'image/jpeg',
    provider: 'gemini' as const,
    model: 'gemini-helium',
    apiKey: 'key',
  }

  it('recognizes an image that is not a receipt', async () => {
    const fetchMock = vi.fn(async () =>
      geminiSuccess(
        validRaw({
          is_receipt: false,
          amount: null,
          currency: null,
          sender_name: null,
          sender_cuit: null,
          receiver_name: null,
          receiver_alias_or_cbu: null,
          operation_id: null,
          wallet_or_bank: null,
          receipt_datetime: null,
          field_status: {
            amount: 'absent',
            currency: 'absent',
            sender_name: 'absent',
            sender_cuit: 'absent',
            receiver_name: 'absent',
            receiver_alias_or_cbu: 'absent',
            operation_id: 'absent',
            wallet_or_bank: 'absent',
            receipt_datetime: 'absent',
          },
          confidence_score: 0.99,
        }),
      ),
    )
    const result = await analyzeReceiptDocument({
      ...base,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.extraction.isReceipt).toBe(false)
    expect(result.extraction.amount).toBeNull()
  })

  it('accepts incomplete but well-typed data as nulls with statuses', async () => {
    const raw = validRaw({
      receiver_alias_or_cbu: null,
      operation_id: null,
      field_status: {
        ...validRaw().field_status,
        receiver_alias_or_cbu: 'illegible',
        operation_id: 'absent',
      },
    })
    const fetchMock = vi.fn(async () => geminiSuccess(raw))
    const result = await analyzeReceiptDocument({
      ...base,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.extraction.receiverAliasOrCbu).toBeNull()
    expect(result.extraction.fieldStatus.receiver_alias_or_cbu).toBe('illegible')
    expect(result.extraction.fieldStatus.operation_id).toBe('absent')
  })

  it('rejects malformed responses (missing fields / wrong types / invalid JSON)', async () => {
    const missing = vi.fn(async () =>
      geminiSuccess({ ...validRaw(), field_status: undefined }),
    )
    await expect(
      analyzeReceiptDocument({ ...base, fetchImpl: missing as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'malformed_response' })

    const wrongType = vi.fn(async () =>
      geminiSuccess({ ...validRaw(), is_receipt: 'yes' }),
    )
    await expect(
      analyzeReceiptDocument({ ...base, fetchImpl: wrongType as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'malformed_response' })

    const badJson = vi.fn(async () =>
      jsonResponse({ candidates: [{ content: { parts: [{ text: '{nope' }] } }] }),
    )
    await expect(
      analyzeReceiptDocument({ ...base, fetchImpl: badJson as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'malformed_response' })
  })

  it('maps timeout, invalid key and provider 5xx errors', async () => {
    const timeout = vi.fn(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
    })
    await expect(
      analyzeReceiptDocument({ ...base, fetchImpl: timeout as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'timeout', retryable: true })

    const invalidKey = vi.fn(async () =>
      jsonResponse({ error: { message: 'API key not valid' } }, 400),
    )
    await expect(
      analyzeReceiptDocument({ ...base, fetchImpl: invalidKey as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'invalid_key', retryable: false })

    const serverError = vi.fn(async () =>
      jsonResponse({ error: { message: 'overloaded' } }, 503),
    )
    await expect(
      analyzeReceiptDocument({ ...base, fetchImpl: serverError as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'provider_unavailable', retryable: true })
  })

  it('rejects missing provider key/model before calling fetch', async () => {
    const fetchMock = vi.fn()
    await expect(
      analyzeReceiptDocument({
        ...base,
        apiKey: '',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'provider_not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('parses structured visual tampering flags with explanations', async () => {
    const raw = validRaw({
      visual_tampering_flags: [
        {
          code: 'inconsistent_typography',
          description: 'La tipografía del importe no coincide con el resto.',
          severity: 'high',
        },
        {
          code: 'misaligned_numbers',
          description: 'Números desalineados.',
          severity: 'low',
        },
      ],
      confidence_score: 0.6,
    })
    const fetchMock = vi.fn(async () => geminiSuccess(raw))
    const result = await analyzeReceiptDocument({
      ...base,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.extraction.visualTamperingFlags).toEqual(raw.visual_tampering_flags)
    expect(result.extraction.confidenceScore).toBe(0.6)
  })

  it('rejects unknown tampering flag codes via strict schema', () => {
    const parsed = receiptVisionResponseSchema.safeParse(
      validRaw({
        visual_tampering_flags: [
          { code: 'invented_code', description: 'x', severity: 'high' },
        ],
      }),
    )
    expect(parsed.success).toBe(false)
  })
})

describe('buildReceiptExtraction', () => {
  it('keeps raw values for fraud diagnostics while returning normalized fields', () => {
    const parsed = receiptVisionResponseSchema.parse(
      validRaw({ amount: '1.000,50', receipt_datetime: 'bad-date' }),
    )
    const extraction = buildReceiptExtraction(parsed)
    expect(extraction.amount).toBe(1000.5)
    expect(extraction.receiptDatetime).toBeNull()
    expect(extraction.rawReceiptDatetime).toBe('bad-date')
  })
})

describe('analyzeReceiptDocument — provider parity', () => {
  const providers = [
    { provider: 'gemini' as const, model: 'gemini-helium', success: geminiSuccess },
    { provider: 'anthropic' as const, model: 'claude-haiku-5-5', success: anthropicSuccess },
    { provider: 'openai' as const, model: 'gpt-6-luna', success: openaiSuccess },
  ]

  it.each(providers)(
    '$provider sends a schema-constrained image request and validates the response',
    async ({ provider, model, success }) => {
      const fetchMock = vi.fn(async () => success(validRaw()))
      await analyzeReceiptDocument({
        buffer: JPEG,
        mimeType: 'image/jpeg',
        provider,
        model,
        apiKey: 'provider-key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
      const body = JSON.parse(
        String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
      )
      if (provider === 'gemini') {
        expect(body.generationConfig.responseSchema).toBeTruthy()
      } else if (provider === 'anthropic') {
        expect(body.tools[0].input_schema).toBeTruthy()
      } else {
        expect(body.text.format).toMatchObject({
          type: 'json_schema',
          strict: true,
        })
      }
    },
  )

  it.each(providers)(
    '$provider maps auth, rate limit, timeout, unavailable and invalid request errors',
    async ({ provider, model }) => {
      const base = {
        buffer: JPEG,
        mimeType: 'image/jpeg',
        provider,
        model,
        apiKey: 'provider-key',
      }
      const run = (fetchImpl: typeof fetch) =>
        analyzeReceiptDocument({ ...base, fetchImpl })

      await expect(
        run(vi.fn(async () => jsonResponse({ error: { message: 'bad key' } }, 401)) as unknown as typeof fetch),
      ).rejects.toMatchObject({ code: 'invalid_key', retryable: false })
      await expect(
        run(vi.fn(async () => jsonResponse({ error: { message: 'rate limit' } }, 429)) as unknown as typeof fetch),
      ).rejects.toMatchObject({ code: 'rate_limited', retryable: true })
      await expect(
        run(
          vi.fn(async () => {
            throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
          }) as unknown as typeof fetch,
        ),
      ).rejects.toMatchObject({ code: 'timeout', retryable: true })
      await expect(
        run(vi.fn(async () => jsonResponse({ error: { message: 'overloaded' } }, 503)) as unknown as typeof fetch),
      ).rejects.toMatchObject({ code: 'provider_unavailable', retryable: true })
      await expect(
        run(vi.fn(async () => jsonResponse({ error: { message: 'model not found' } }, 404)) as unknown as typeof fetch),
      ).rejects.toMatchObject({ code: 'invalid_request', retryable: false })
    },
  )

  it.each(providers)(
    '$provider rejects incomplete structured responses through the strict Zod schema',
    async ({ provider, model, success }) => {
      const fetchMock = vi.fn(async () =>
        success(validRaw({ field_status: undefined })),
      )
      await expect(
        analyzeReceiptDocument({
          buffer: JPEG,
          mimeType: 'image/jpeg',
          provider,
          model,
          apiKey: 'provider-key',
          fetchImpl: fetchMock as unknown as typeof fetch,
        }),
      ).rejects.toMatchObject({ code: 'malformed_response' })
    },
  )
})
