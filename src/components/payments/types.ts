import type {
  ApprovalMode,
  ConfigAiProvider,
  PaymentReceiptRow,
  ReceiptStatus,
} from '@/lib/payments/types';

// The listing endpoint returns an explicit subset of payment_receipts
// columns (no raw_ai_json, ctwa_clid or CAPI response bodies). Keep the
// client contract aligned with RECEIPT_LIST_COLUMNS in
// src/app/api/payments/receipts/route.ts.
export type ReceiptListRow = Pick<
  PaymentReceiptRow,
  | 'id'
  | 'account_id'
  | 'conversation_id'
  | 'contact_id'
  | 'message_id'
  | 'image_sha256'
  | 'media_url'
  | 'mime_type'
  | 'file_size_bytes'
  | 'status'
  | 'rejection_reason'
  | 'processing_error'
  | 'amount'
  | 'currency'
  | 'sender_name'
  | 'sender_cuit'
  | 'receiver_name'
  | 'receiver_alias_or_cbu'
  | 'operation_id'
  | 'wallet_or_bank'
  | 'receipt_datetime'
  | 'is_receipt'
  | 'visual_tampering_flags'
  | 'confidence_score'
  | 'duplicate_of_receipt_id'
  | 'capi_event_id'
  | 'capi_sent'
  | 'capi_sent_at'
  | 'capi_last_error'
  | 'capi_permanent_error'
  | 'waba_id'
  | 'reviewed_by'
  | 'reviewed_at'
  | 'created_at'
  | 'updated_at'
>;

export interface ReceiptPagination {
  page: number;
  limit: number;
  total: number;
}

export interface ReceiptListResponse {
  receipts: ReceiptListRow[];
  pagination: ReceiptPagination;
}

export interface ReceiptReviewResponse {
  receipt: ReceiptListRow;
}

export type ReceiptReviewPayload =
  | { action: 'approve'; amount?: string | number }
  | { action: 'reject'; reason?: string }
  | { action: 'retry_capi' };

export type ReceiptStatusFilter = 'all' | ReceiptStatus;

export type ReceiptCapiState =
  'sent' | 'pending' | 'error' | 'permanent_error' | 'not_sent';

export interface CapiConfig {
  configured: boolean;
  enabled: boolean;
  dataset_id: string | null;
  test_event_code: string | null;
  default_currency: string;
  approval_mode: ApprovalMode;
  allowed_aliases: string[];
  max_receipt_age_hours: number;
  min_confidence_score: number;
  ai_provider: ConfigAiProvider | null;
  ai_model: string | null;
  plan_tier: string;
  monthly_receipt_limit: number;
  receipts_used_this_month: number;
  quota_reset_at: string | null;
  hasAccessToken: boolean;
  hasAiApiKey: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface CapiConfigUpdatePayload {
  enabled?: boolean;
  dataset_id?: string | null;
  access_token?: string;
  clear_access_token?: boolean;
  test_event_code?: string | null;
  default_currency?: string;
  approval_mode?: ApprovalMode;
  allowed_aliases?: string[];
  max_receipt_age_hours?: number;
  min_confidence_score?: number;
  ai_provider?: ConfigAiProvider;
  ai_model?: string | null;
  ai_api_key?: string;
  clear_ai_api_key?: boolean;
}

export interface CapiTestResponse {
  ok: boolean;
  dataset?: { id?: string | null; name?: string | null } | null;
  waba_checked?: boolean;
  waba_dataset_id?: string | null;
  test_event?: {
    sent?: boolean;
    test_event_code?: string;
    events_received?: number;
    fbtrace_id?: string | null;
    code?: string;
  } | null;
}
