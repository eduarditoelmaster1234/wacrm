import { describe, expect, it } from 'vitest'
import { evaluateReceiptFraud, type FraudConfig } from './receipt-anti-fraud'
import type { ReceiptExtraction } from './receipt-vision'

const NOW = new Date('2026-12-21T12:00:00.000Z')

function extraction(overrides: Partial<ReceiptExtraction> = {}): ReceiptExtraction {
  return {
    isReceipt: true,
    amount: 12345.67,
    currency: 'ARS',
    senderName: 'Juan Perez',
    senderCuit: '20123456789',
    receiverName: 'Casino Demo',
    receiverAliasOrCbu: 'casino.demo',
    operationId: 'OP-123',
    walletOrBank: 'Mercado Pago',
    receiptDatetime: '2026-12-20T18:30:00.000Z',
    fieldStatus: {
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
    visualTamperingFlags: [],
    confidenceScore: 0.95,
    rawAmount: 12345.67,
    rawCurrency: 'ARS',
    rawReceiptDatetime: '2026-12-20T15:30:00-03:00',
    ...overrides,
  }
}

const AUTO_CONFIG: FraudConfig = {
  allowedAliases: ['casino.demo'],
  maxReceiptAgeHours: 24,
  approvalMode: 'auto',
  minConfidenceScore: 0.75,
}

describe('evaluateReceiptFraud', () => {
  it('approves a clean receipt in automatic mode', () => {
    const result = evaluateReceiptFraud({
      extraction: extraction(),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(result.status).toBe('approved')
    expect(result.rejectionReason).toBeNull()
    expect(result.matchedAlias).toBe('casino.demo')
  })

  it('keeps manual approval as pending_review by default', () => {
    const result = evaluateReceiptFraud({
      extraction: extraction(),
      config: { ...AUTO_CONFIG, approvalMode: 'manual' },
      now: NOW,
    })
    expect(result.status).toBe('pending_review')
    expect(result.rejectionReason).toBe('manual_approval_required')
  })

  it('rejects items that are not receipts', () => {
    const result = evaluateReceiptFraud({
      extraction: extraction({ isReceipt: false }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(result.status).toBe('rejected')
    expect(result.rejectionReason).toBe('not_a_receipt')
  })

  it('marks a duplicate operation as duplicate', () => {
    const result = evaluateReceiptFraud({
      extraction: extraction(),
      config: AUTO_CONFIG,
      now: NOW,
      duplicateReceiptId: 'receipt-original',
    })
    expect(result).toMatchObject({
      status: 'duplicate',
      rejectionReason: 'duplicate_operation',
      duplicateOfReceiptId: 'receipt-original',
    })
  })

  it('accepts case-insensitive aliases and normalized CBU digits', () => {
    const alias = evaluateReceiptFraud({
      extraction: extraction({ receiverAliasOrCbu: ' @Casino.Demo ' }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(alias.status).toBe('approved')

    const cbu = evaluateReceiptFraud({
      extraction: extraction({ receiverAliasOrCbu: '00000031 00010000001234' }),
      config: { ...AUTO_CONFIG, allowedAliases: ['0000003100010000001234'] },
      now: NOW,
    })
    expect(cbu.status).toBe('approved')
  })

  it('sends a wrong receiver alias to pending_review', () => {
    const result = evaluateReceiptFraud({
      extraction: extraction({ receiverAliasOrCbu: 'otro.alias' }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(result.status).toBe('pending_review')
    expect(result.rejectionReason).toBe('receiver_mismatch')
  })

  it('does not treat an empty alias list as verified receiver', () => {
    const result = evaluateReceiptFraud({
      extraction: extraction(),
      config: { ...AUTO_CONFIG, allowedAliases: [] },
      now: NOW,
    })
    expect(result.status).toBe('pending_review')
    expect(result.rejectionReason).toBe('receiver_not_configured')
  })

  it('sends expired and future receipts to pending_review', () => {
    const old = evaluateReceiptFraud({
      extraction: extraction({ receiptDatetime: '2026-12-19T12:00:00.000Z' }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(old.status).toBe('pending_review')
    expect(old.rejectionReason).toBe('receipt_too_old')

    const future = evaluateReceiptFraud({
      extraction: extraction({ receiptDatetime: '2026-12-22T12:00:00.000Z' }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(future.status).toBe('pending_review')
    expect(future.rejectionReason).toBe('receipt_date_in_future')
  })

  it('rejects invalid amounts and currencies', () => {
    const zero = evaluateReceiptFraud({
      extraction: extraction({ amount: 0 }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(zero.status).toBe('pending_review')
    expect(zero.rejectionReason).toBe('invalid_amount')

    const neg = evaluateReceiptFraud({
      extraction: extraction({ amount: -50 }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(neg.status).toBe('pending_review')

    const badCurrency = evaluateReceiptFraud({
      extraction: extraction({ currency: null, rawCurrency: 'pesos' }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(badCurrency.status).toBe('pending_review')
  })

  it('flags manipulation signals as suspect_fake and non-serious flags as pending', () => {
    const high = evaluateReceiptFraud({
      extraction: extraction({
        visualTamperingFlags: [
          {
            code: 'editing_artifacts',
            description: 'Artefactos de edición visibles.',
            severity: 'high',
          },
        ],
      }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(high.status).toBe('suspect_fake')
    expect(high.rejectionReason).toBe('visual_tampering')

    const low = evaluateReceiptFraud({
      extraction: extraction({
        visualTamperingFlags: [
          {
            code: 'misaligned_numbers',
            description: 'Leve desalineación.',
            severity: 'low',
          },
        ],
      }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(low.status).toBe('pending_review')
  })

  it('requires sufficient confidence and complete required fields', () => {
    const lowConf = evaluateReceiptFraud({
      extraction: extraction({ confidenceScore: 0.5 }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(lowConf.status).toBe('pending_review')
    expect(lowConf.reasons).toContain('low_confidence')

    const missingOp = evaluateReceiptFraud({
      extraction: extraction({
        operationId: null,
        fieldStatus: { ...extraction().fieldStatus, operation_id: 'absent' },
      }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(missingOp.status).toBe('pending_review')
    expect(missingOp.reasons).toContain('missing_operation_id')

    const doubtful = evaluateReceiptFraud({
      extraction: extraction({
        fieldStatus: { ...extraction().fieldStatus, amount: 'doubtful' },
      }),
      config: AUTO_CONFIG,
      now: NOW,
    })
    expect(doubtful.status).toBe('pending_review')
    expect(doubtful.reasons).toContain('amount_doubtful')
  })
})
