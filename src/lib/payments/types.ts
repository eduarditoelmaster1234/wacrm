// Shared server-side types for the payment-receipt reader, anti-fraud
// engine and Meta CAPI integration. Keep these aligned with migration
// 071_payment_receipts_and_capi.sql.

export type ReceiptStatus =
  | 'processing'
  | 'approved'
  | 'pending_review'
  | 'duplicate'
  | 'suspect_fake'
  | 'rejected'
  | 'error'

/** Statuses that reserve an operation_id against another approval. */
export const BLOCKING_OPERATION_STATUSES: readonly ReceiptStatus[] = [
  'processing',
  'approved',
  'pending_review',
  'suspect_fake',
] as const

export type ReceiptAiProvider = 'gemini' | 'anthropic' | 'openai'
export type ConfigAiProvider = ReceiptAiProvider | 'platform_default'
export type ApprovalMode = 'auto' | 'manual'

export interface MetaCapiConfigRow {
  id: string
  account_id: string
  enabled: boolean
  dataset_id: string | null
  access_token_encrypted: string | null
  test_event_code: string | null
  default_currency: string
  approval_mode: ApprovalMode
  allowed_aliases: string[]
  max_receipt_age_hours: number
  min_confidence_score: number | string | null
  ai_provider: ConfigAiProvider
  ai_model: string | null
  ai_api_key_encrypted: string | null
  plan_tier: string
  monthly_receipt_limit: number
  receipts_used_this_month: number
  quota_reset_at: string | null
  created_at: string
  updated_at: string
}

export interface PaymentReceiptRow {
  id: string
  account_id: string
  conversation_id: string
  contact_id: string
  message_id: string | null
  image_sha256: string | null
  media_url: string | null
  storage_path: string | null
  mime_type: string | null
  file_size_bytes: number | null
  status: ReceiptStatus
  rejection_reason: string | null
  processing_error: string | null
  amount: number | string | null
  currency: string | null
  sender_name: string | null
  sender_cuit: string | null
  receiver_name: string | null
  receiver_alias_or_cbu: string | null
  operation_id: string | null
  wallet_or_bank: string | null
  receipt_datetime: string | null
  is_receipt: boolean | null
  visual_tampering_flags: string[]
  confidence_score: number | string | null
  raw_ai_json: unknown
  duplicate_of_receipt_id: string | null
  capi_event_id: string | null
  capi_event_time: string | null
  capi_sent: boolean
  capi_sent_at: string | null
  capi_response: unknown
  capi_attempts: number
  capi_next_attempt_at: string | null
  capi_locked_until: string | null
  capi_last_error: string | null
  capi_permanent_error: boolean
  ctwa_clid: string | null
  waba_id: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  created_at: string
  updated_at: string
}

export interface PaymentReceiptJobRow {
  id: string
  account_id: string
  kind: 'process_receipt'
  dedupe_key: string
  receipt_id: string | null
  conversation_id: string
  contact_id: string
  message_id: string | null
  payload: ReceiptJobPayload
  status: 'pending' | 'running' | 'completed' | 'failed'
  attempts: number
  max_attempts: number
  available_at: string
  locked_at: string | null
  locked_until: string | null
  lease_owner: string | null
  last_error: string | null
  result: unknown
  created_at: string
  updated_at: string
}

export interface ReceiptJobPayload {
  whatsapp_message_id: string | null
  media_id: string | null
  media_url: string | null
  storage_path: string | null
  storage_bucket: string | null
  mime_type: string | null
  file_name: string | null
  message_timestamp: string | null
  ctwa_clid: string | null
  waba_id: string | null
}

export const MAX_CAPI_ATTEMPTS = 8
