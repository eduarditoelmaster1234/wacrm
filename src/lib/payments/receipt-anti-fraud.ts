import {
  FIELD_STATUS_VALUES,
  normalizePaymentIdentifier,
  type FieldStatus,
  type ReceiptExtraction,
} from './receipt-vision'
import type { ApprovalMode, ReceiptStatus } from './types'

// ============================================================
// Anti-fraud rules engine — pure, deterministic, unit-testable.
//
// IMPORTANT: passing these rules (including zero visual flags) is a
// rules-based + visual-analysis decision. It is NOT proof that a bank
// transfer settled. Automatic approval is explicitly documented as
// such in the receipt processor.
// ============================================================

export interface FraudConfig {
  allowedAliases: string[]
  maxReceiptAgeHours: number
  approvalMode: ApprovalMode
  minConfidenceScore: number
}

export interface FraudEvaluationInput {
  extraction: ReceiptExtraction
  config: FraudConfig
  now?: Date
  /** Id of an existing receipt that already holds this operation_id. */
  duplicateReceiptId?: string | null
}

export interface FraudDecision {
  status: Extract<
    ReceiptStatus,
    'approved' | 'pending_review' | 'suspect_fake' | 'duplicate' | 'rejected'
  >
  rejectionReason: string | null
  reasons: string[]
  matchedAlias: string | null
  duplicateOfReceiptId: string | null
}

const FUTURE_TOLERANCE_MS = 10 * 60 * 1000
const MAX_AMOUNT = 999_999_999_999.99

const REQUIRED_FIELDS = [
  'amount',
  'currency',
  'receiver_alias_or_cbu',
  'operation_id',
  'receipt_datetime',
] as const

function isFieldStatus(value: unknown): value is FieldStatus {
  return (
    typeof value === 'string' &&
    (FIELD_STATUS_VALUES as readonly string[]).includes(value)
  )
}

export function evaluateReceiptFraud(input: FraudEvaluationInput): FraudDecision {
  const { extraction, config } = input
  const now = input.now ?? new Date()

  if (!extraction.isReceipt) {
    return {
      status: 'rejected',
      rejectionReason: 'not_a_receipt',
      reasons: ['not_a_receipt'],
      matchedAlias: null,
      duplicateOfReceiptId: null,
    }
  }

  if (input.duplicateReceiptId) {
    return {
      status: 'duplicate',
      rejectionReason: 'duplicate_operation',
      reasons: ['duplicate_operation'],
      matchedAlias: null,
      duplicateOfReceiptId: input.duplicateReceiptId,
    }
  }

  // Severe visual manipulation signals win over normal checks.
  const seriousFlags = extraction.visualTamperingFlags.filter(
    (flag) =>
      flag.severity === 'high' ||
      (flag.code === 'contradictory_information' && flag.severity === 'medium'),
  )
  if (seriousFlags.length > 0) {
    return {
      status: 'suspect_fake',
      rejectionReason: 'visual_tampering',
      reasons: seriousFlags.map((flag) => `flag:${flag.code}`),
      matchedAlias: null,
      duplicateOfReceiptId: null,
    }
  }

  const reasons: string[] = []
  const add = (reason: string) => {
    if (!reasons.includes(reason)) reasons.push(reason)
  }

  // Field status uncertainty. Any illegible/doubtful field is treated
  // as uncertainty about authenticity; absent optional fields are fine.
  for (const [field, status] of Object.entries(extraction.fieldStatus)) {
    if (!isFieldStatus(status)) {
      add(`invalid_field_status:${field}`)
      continue
    }
    if (status === 'illegible' || status === 'doubtful') {
      add(`${field}_${status}`)
    }
  }

  const valueForField: Record<string, string | number | null> = {
    amount: extraction.amount,
    currency: extraction.currency,
    sender_name: extraction.senderName,
    sender_cuit: extraction.senderCuit,
    receiver_name: extraction.receiverName,
    receiver_alias_or_cbu: extraction.receiverAliasOrCbu,
    operation_id: extraction.operationId,
    wallet_or_bank: extraction.walletOrBank,
    receipt_datetime: extraction.receiptDatetime,
  }

  // A non-null field marked absent/illegible/doubtful is contradictory.
  for (const [field, value] of Object.entries(valueForField)) {
    const status = extraction.fieldStatus[field as keyof typeof extraction.fieldStatus]
    if (value !== null && status && status !== 'identified') {
      add(`${field}_${status}`)
    }
  }

  // Required fields must be identified and non-null.
  for (const field of REQUIRED_FIELDS) {
    const status = extraction.fieldStatus[field]
    const value = valueForField[field]
    if (value === null || value === undefined) {
      add(
        field === 'receiver_alias_or_cbu'
          ? 'missing_receiver'
          : field === 'receipt_datetime'
            ? 'missing_receipt_date'
            : field === 'operation_id'
              ? 'missing_operation_id'
              : `missing_${field}`,
      )
    } else if (status !== 'identified') {
      add(`${field}_${status ?? 'unknown'}`)
    }
  }

  // Amount
  if (
    extraction.amount !== null &&
    (!Number.isFinite(extraction.amount) ||
      extraction.amount <= 0 ||
      extraction.amount > MAX_AMOUNT)
  ) {
    add('invalid_amount')
  }

  // Currency (already normalized to supported ISO 4217).
  if (
    extraction.currency === null &&
    extraction.rawCurrency !== null
  ) {
    add('invalid_currency')
  }

  // Date / age
  if (extraction.receiptDatetime) {
    const receiptDate = new Date(extraction.receiptDatetime)
    if (Number.isNaN(receiptDate.getTime())) {
      add('invalid_receipt_date')
    } else {
      if (receiptDate.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
        add('receipt_date_in_future')
      }
      const maxAgeMs =
        (Number.isFinite(config.maxReceiptAgeHours)
          ? config.maxReceiptAgeHours
          : 24) *
        60 *
        60 *
        1000
      if (now.getTime() - receiptDate.getTime() > maxAgeMs) {
        add('receipt_too_old')
      }
    }
  } else if (extraction.rawReceiptDatetime !== null) {
    add('invalid_receipt_date')
  }

  // Receiver alias / CBU / CVU — exact normalized comparison only.
  let matchedAlias: string | null = null
  const normalizedReceiver = normalizePaymentIdentifier(
    extraction.receiverAliasOrCbu,
  )
  const configuredAliases = config.allowedAliases ?? []

  if (!normalizedReceiver) {
    // Already captured as missing_receiver above.
  } else if (configuredAliases.length === 0) {
    // Absence of configured aliases does NOT verify any receiver.
    add('receiver_not_configured')
  } else {
    const match = configuredAliases.find(
      (alias) => normalizePaymentIdentifier(alias) === normalizedReceiver,
    )
    if (match) {
      matchedAlias = match
    } else {
      add('receiver_mismatch')
    }
  }

  // Non-serious visual flags still require human review.
  if (extraction.visualTamperingFlags.length > 0) {
    add('visual_tampering_flags')
  }

  // Confidence threshold (configurable, conservative default 0.75).
  const minConfidence = Number.isFinite(config.minConfidenceScore)
    ? config.minConfidenceScore
    : 0.75
  if (
    !Number.isFinite(extraction.confidenceScore) ||
    extraction.confidenceScore < minConfidence
  ) {
    add('low_confidence')
  }

  if (reasons.length > 0) {
    return {
      status: 'pending_review',
      rejectionReason: reasons[0],
      reasons,
      matchedAlias,
      duplicateOfReceiptId: null,
    }
  }

  if (config.approvalMode !== 'auto') {
    return {
      status: 'pending_review',
      rejectionReason: 'manual_approval_required',
      reasons: ['manual_approval_required'],
      matchedAlias,
      duplicateOfReceiptId: null,
    }
  }

  return {
    status: 'approved',
    rejectionReason: null,
    reasons: [],
    matchedAlias,
    duplicateOfReceiptId: null,
  }
}
