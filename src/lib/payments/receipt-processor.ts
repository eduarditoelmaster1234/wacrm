import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { resolveAccountLine } from '@/lib/whatsapp/line-credentials'
import {
  downloadMedia,
  getMediaUrl,
  MediaTooLargeError,
} from '@/lib/whatsapp/meta-api'
import { isMetaMediaId } from '@/lib/whatsapp/meta-media-url'

import { evaluateReceiptFraud } from './receipt-anti-fraud'
import { resolveReceiptAiConfig, getReceiptAiTimeoutMs } from './receipt-ai-config'
import {
  analyzeReceiptDocument,
  RECEIPT_MAX_BYTES,
  ReceiptVisionError,
  sha256Hex,
  validateReceiptFile,
} from './receipt-vision'
import {
  cleanCtwaClid,
  sendPurchaseEvent,
  MetaCapiError,
} from './meta-capi'
import {
  BLOCKING_OPERATION_STATUSES,
  MAX_CAPI_ATTEMPTS,
  type MetaCapiConfigRow,
  type PaymentReceiptJobRow,
  type PaymentReceiptRow,
  type ReceiptJobPayload,
} from './types'

export class PaymentProcessingError extends Error {
  readonly code: string
  readonly retryable: boolean
  constructor(code: string, message: string, retryable = true) {
    super(message)
    this.name = 'PaymentProcessingError'
    this.code = code
    this.retryable = retryable
  }
}

function firstRow<T>(data: T | T[] | null | undefined): T | null {
  if (!data) return null
  return Array.isArray(data) ? (data[0] ?? null) : data
}

function rowsOf<T>(data: T | T[] | null | undefined): T[] {
  if (!data) return []
  return Array.isArray(data) ? data : [data]
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: string; message?: string }
  return (
    e.code === '23505' ||
    /duplicate key|unique constraint/i.test(e.message ?? '')
  )
}

function nowIso(nowFn: () => Date): string {
  return nowFn().toISOString()
}

function backoffMs(attempt: number, baseMs = 30_000, maxMs = 60 * 60 * 1000): number {
  const exponent = Math.max(0, attempt - 1)
  return Math.min(baseMs * 2 ** exponent, maxMs)
}

export interface QuotaReservation {
  reserved: boolean
  reason?: string
  used?: number
  limit?: number
  resetAt?: string | null
}

export async function reserveReceiptQuota(
  db: SupabaseClient,
  accountId: string,
): Promise<QuotaReservation> {
  const { data, error } = await db.rpc('reserve_receipt_quota', {
    p_account_id: accountId,
  })
  if (error) {
    console.error('[payments] reserve_receipt_quota failed:', error.message)
    throw new PaymentProcessingError(
      'quota_check_failed',
      'No se pudo verificar la cuota del lector de comprobantes.',
      true,
    )
  }
  const payload = firstRow<Record<string, unknown>>(
    data as Record<string, unknown> | Record<string, unknown>[] | null,
  )
  if (!payload || typeof payload.reserved !== 'boolean') {
    throw new PaymentProcessingError(
      'quota_check_failed',
      'Respuesta inválida al reservar la cuota.',
      true,
    )
  }
  return {
    reserved: payload.reserved,
    reason: typeof payload.reason === 'string' ? payload.reason : undefined,
    used: typeof payload.used === 'number' ? payload.used : undefined,
    limit: typeof payload.limit === 'number' ? payload.limit : undefined,
    resetAt: typeof payload.reset_at === 'string' ? payload.reset_at : null,
  }
}

async function loadConfigRow(
  db: SupabaseClient,
  accountId: string,
): Promise<MetaCapiConfigRow | null> {
  const { data, error } = await db
    .from('meta_capi_configs')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) {
    console.error('[payments] load meta_capi_configs failed:', error.message)
    throw new PaymentProcessingError('config_load_failed', error.message, true)
  }
  return (data as MetaCapiConfigRow | null) ?? null
}

async function markReceiptError(
  db: SupabaseClient,
  receiptId: string,
  accountId: string,
  code: string,
): Promise<void> {
  try {
    await db
      .from('payment_receipts')
      .update({
        status: 'error',
        processing_error: code,
        updated_at: new Date().toISOString(),
      })
      .eq('id', receiptId)
      .eq('account_id', accountId)
  } catch (err) {
    console.error('[payments] could not mark receipt error:', err)
  }
}

// ============================================================
// Core receipt processing
// ============================================================

export interface ProcessReceiptFileArgs {
  db?: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  /** Internal messages.id (UUID), not Meta's wamid. */
  messageId: string | null
  /** Optional for callers/tests; the processor always recomputes it. */
  imageSha256?: string
  buffer: Buffer
  mimeType: string
  mediaUrl: string | null
  storagePath: string | null
  ctwaClid: string | null
  wabaId: string | null
  fileSizeBytes: number
  fileName?: string | null
  now?: () => Date
  analyze?: typeof analyzeReceiptDocument
  fetchImpl?: typeof fetch
}

export interface ProcessReceiptResult {
  receipt: PaymentReceiptRow
  outcome: 'processed' | 'duplicate'
  duplicateOfReceiptId: string | null
}

async function createBinaryDuplicateReceipt(args: {
  db: SupabaseClient
  original: PaymentReceiptRow
  accountId: string
  conversationId: string
  contactId: string
  messageId: string | null
  mediaUrl: string | null
  storagePath: string | null
  mimeType: string
  fileSizeBytes: number
  ctwaClid: string | null
  wabaId: string | null
  now: () => Date
}): Promise<ProcessReceiptResult> {
  const { db, original } = args
  const insertRow = {
    account_id: args.accountId,
    conversation_id: args.conversationId,
    contact_id: args.contactId,
    message_id: args.messageId,
    // Unique index protects the original bytes; the duplicate audit row
    // keeps the link to the original and copies displayable fields.
    image_sha256: null,
    media_url: args.mediaUrl,
    storage_path: args.storagePath,
    mime_type: args.mimeType,
    file_size_bytes: args.fileSizeBytes,
    status: 'duplicate',
    rejection_reason: 'duplicate_file',
    duplicate_of_receipt_id: original.id,
    amount: original.amount,
    currency: original.currency,
    sender_name: original.sender_name,
    sender_cuit: original.sender_cuit,
    receiver_name: original.receiver_name,
    receiver_alias_or_cbu: original.receiver_alias_or_cbu,
    operation_id: original.operation_id,
    wallet_or_bank: original.wallet_or_bank,
    receipt_datetime: original.receipt_datetime,
    is_receipt: original.is_receipt,
    visual_tampering_flags: original.visual_tampering_flags ?? [],
    confidence_score: original.confidence_score,
    raw_ai_json: null,
    ctwa_clid: args.ctwaClid,
    waba_id: args.wabaId,
    updated_at: nowIso(args.now),
  }

  const { data, error } = await db
    .from('payment_receipts')
    .insert(insertRow)
    .select('*')
    .single()

  if (!error && data) {
    return {
      receipt: data as PaymentReceiptRow,
      outcome: 'duplicate',
      duplicateOfReceiptId: original.id,
    }
  }

  if (error && isUniqueViolation(error) && args.messageId) {
    const { data: raced } = await db
      .from('payment_receipts')
      .select('*')
      .eq('account_id', args.accountId)
      .eq('message_id', args.messageId)
      .maybeSingle()
    if (raced) {
      const row = raced as PaymentReceiptRow
      return {
        receipt: row,
        outcome: 'duplicate',
        duplicateOfReceiptId: row.duplicate_of_receipt_id ?? original.id,
      }
    }
  }

  throw new PaymentProcessingError(
    'duplicate_record_failed',
    error?.message ?? 'No se pudo registrar el comprobante duplicado.',
    true,
  )
}

export async function processReceiptFile(
  args: ProcessReceiptFileArgs,
): Promise<ProcessReceiptResult> {
  const db = args.db ?? supabaseAdmin()
  const nowFn = args.now ?? (() => new Date())
  const analyze = args.analyze ?? analyzeReceiptDocument

  // File preflight BEFORE any quota reservation or AI call. The SHA-256
  // is always computed from the original bytes inside this processor.
  try {
    validateReceiptFile(args.buffer, args.mimeType)
  } catch (err) {
    if (err instanceof ReceiptVisionError) {
      throw new PaymentProcessingError(err.code, err.message, err.retryable)
    }
    throw err
  }
  const imageSha256 = sha256Hex(args.buffer)

  // 1. Same-message idempotency. A redelivery or a recovered job must
  // never create a second receipt for the same message.
  let resumable: PaymentReceiptRow | null = null
  if (args.messageId) {
    const { data: byMessage, error: byMessageErr } = await db
      .from('payment_receipts')
      .select('*')
      .eq('account_id', args.accountId)
      .eq('message_id', args.messageId)
      .maybeSingle()
    if (byMessageErr) {
      throw new PaymentProcessingError('receipt_lookup_failed', byMessageErr.message, true)
    }
    if (byMessage) {
      const existing = byMessage as PaymentReceiptRow
      if (existing.status !== 'error' && existing.status !== 'processing') {
        return {
          receipt: existing,
          outcome: existing.status === 'duplicate' ? 'duplicate' : 'processed',
          duplicateOfReceiptId:
            existing.duplicate_of_receipt_id ??
            (existing.status === 'duplicate' ? existing.id : null),
        }
      }
      resumable = existing
    }
  }

  // 2. Binary duplicate check by SHA-256 (before any AI/quota use).
  if (!resumable) {
    const { data: byHash, error: byHashErr } = await db
      .from('payment_receipts')
      .select('*')
      .eq('account_id', args.accountId)
      .eq('image_sha256', imageSha256)
      .maybeSingle()
    if (byHashErr) {
      throw new PaymentProcessingError('receipt_lookup_failed', byHashErr.message, true)
    }
    if (byHash) {
      return createBinaryDuplicateReceipt({
        db,
        original: byHash as PaymentReceiptRow,
        accountId: args.accountId,
        conversationId: args.conversationId,
        contactId: args.contactId,
        messageId: args.messageId,
        mediaUrl: args.mediaUrl,
        storagePath: args.storagePath,
        mimeType: args.mimeType,
        fileSizeBytes: args.fileSizeBytes,
        ctwaClid: args.ctwaClid,
        wabaId: args.wabaId,
        now: nowFn,
      })
    }
  }

  // 3. Create or resume the receipt row in `processing`.
  let receipt: PaymentReceiptRow
  if (resumable) {
    const { data, error } = await db
      .from('payment_receipts')
      .update({
        status: 'processing',
        processing_error: null,
        rejection_reason: null,
        image_sha256: imageSha256,
        media_url: args.mediaUrl,
        storage_path: args.storagePath,
        mime_type: args.mimeType,
        file_size_bytes: args.fileSizeBytes,
        ctwa_clid: args.ctwaClid ?? resumable.ctwa_clid ?? null,
        waba_id: args.wabaId ?? resumable.waba_id ?? null,
        updated_at: nowIso(nowFn),
      })
      .eq('id', resumable.id)
      .eq('account_id', args.accountId)
      .select('*')
      .single()
    if (error || !data) {
      throw new PaymentProcessingError(
        'receipt_update_failed',
        error?.message ?? 'No se pudo reanudar el comprobante.',
        true,
      )
    }
    receipt = data as PaymentReceiptRow
  } else {
    const { data, error } = await db
      .from('payment_receipts')
      .insert({
        account_id: args.accountId,
        conversation_id: args.conversationId,
        contact_id: args.contactId,
        message_id: args.messageId,
        image_sha256: imageSha256,
        media_url: args.mediaUrl,
        storage_path: args.storagePath,
        mime_type: args.mimeType,
        file_size_bytes: args.fileSizeBytes,
        status: 'processing',
        ctwa_clid: args.ctwaClid,
        waba_id: args.wabaId,
      })
      .select('*')
      .single()

    if (error || !data) {
      if (error && isUniqueViolation(error)) {
        // Lost a race with another worker on the same hash or message.
        if (args.messageId) {
          const { data: racedMessage } = await db
            .from('payment_receipts')
            .select('*')
            .eq('account_id', args.accountId)
            .eq('message_id', args.messageId)
            .maybeSingle()
          if (racedMessage) {
            const row = racedMessage as PaymentReceiptRow
            return {
              receipt: row,
              outcome: row.status === 'duplicate' ? 'duplicate' : 'processed',
              duplicateOfReceiptId: row.duplicate_of_receipt_id ?? null,
            }
          }
        }
        const { data: racedHash } = await db
          .from('payment_receipts')
          .select('*')
          .eq('account_id', args.accountId)
          .eq('image_sha256', imageSha256)
          .maybeSingle()
        if (racedHash) {
          return createBinaryDuplicateReceipt({
            db,
            original: racedHash as PaymentReceiptRow,
            accountId: args.accountId,
            conversationId: args.conversationId,
            contactId: args.contactId,
            messageId: args.messageId,
            mediaUrl: args.mediaUrl,
            storagePath: args.storagePath,
            mimeType: args.mimeType,
            fileSizeBytes: args.fileSizeBytes,
            ctwaClid: args.ctwaClid,
            wabaId: args.wabaId,
            now: nowFn,
          })
        }
      }
      throw new PaymentProcessingError(
        'receipt_create_failed',
        error?.message ?? 'No se pudo crear el comprobante.',
        true,
      )
    }
    receipt = data as PaymentReceiptRow
  }

  try {
    // 4. Account feature/config must still be enabled.
    const config = await loadConfigRow(db, args.accountId)
    if (!config || !config.enabled) {
      throw new PaymentProcessingError(
        'feature_disabled',
        'La cuenta no tiene el lector de comprobantes habilitado.',
        false,
      )
    }

    // 5. Resolve provider/model/key from the server-managed Anthropic env.
    let resolvedAi
    try {
      resolvedAi = resolveReceiptAiConfig()
    } catch (err) {
      if (err instanceof ReceiptVisionError) {
        throw new PaymentProcessingError(err.code, err.message, err.retryable)
      }
      throw new PaymentProcessingError(
        'provider_not_configured',
        'No se pudo resolver la configuración del servicio de IA.',
        false,
      )
    }

    // 6. Reserve the monthly receipt quota atomically BEFORE the provider
    // call. The monthly reader limit applies to every account.
    {
      const quota = await reserveReceiptQuota(db, args.accountId)
      if (!quota.reserved) {
        const code =
          quota.reason === 'quota_exceeded' ? 'quota_exceeded' : 'quota_not_configured'
        throw new PaymentProcessingError(
          code,
          code === 'quota_exceeded'
            ? 'La cuenta agotó su cupo mensual de comprobantes.'
            : 'La cuenta no tiene cuota configurada.',
          false,
        )
      }
    }

    // 7. Call the multimodal provider. Any error after the call was
    // attempted keeps the quota consumed (the provider may bill it);
    // errors BEFORE this step never reserve quota.
    let analysis
    try {
      analysis = await analyze({
        buffer: args.buffer,
        mimeType: args.mimeType,
        provider: resolvedAi.provider,
        model: resolvedAi.model,
        apiKey: resolvedAi.apiKey,
        timeoutMs: getReceiptAiTimeoutMs(),
        fetchImpl: args.fetchImpl,
      })
    } catch (err) {
      if (err instanceof ReceiptVisionError) {
        throw new PaymentProcessingError(err.code, err.message, err.retryable)
      }
      const message = err instanceof Error ? err.message : String(err)
      throw new PaymentProcessingError('provider_error', message, true)
    }

    const { extraction, rawResponse } = analysis

    // 8. Operation-id duplicate check before applying fraud outcome.
    let duplicateOf: string | null = null
    if (extraction.operationId) {
      const { data: opRows } = await db
        .from('payment_receipts')
        .select('id')
        .eq('account_id', args.accountId)
        .eq('operation_id', extraction.operationId)
        .neq('id', receipt.id)
        .in('status', [...BLOCKING_OPERATION_STATUSES])
        .limit(1)
      const other = Array.isArray(opRows) ? (opRows[0] as { id?: string } | undefined) : undefined
      if (other?.id) duplicateOf = other.id
    }

    // 9. Anti-fraud rules. Approval is rules + visual analysis only —
    // NOT a bank settlement verification.
    const decision = evaluateReceiptFraud({
      extraction,
      config: {
        allowedAliases: config.allowed_aliases ?? [],
        maxReceiptAgeHours: config.max_receipt_age_hours,
        approvalMode: config.approval_mode,
        minConfidenceScore: Number(config.min_confidence_score ?? 0.75),
      },
      now: nowFn(),
      duplicateReceiptId: duplicateOf,
    })

    const flags = Array.from(
      new Set(extraction.visualTamperingFlags.map((f) => f.code)),
    )
    const updatedAt = nowIso(nowFn)
    const baseUpdate: Record<string, unknown> = {
      status: decision.status,
      rejection_reason: decision.rejectionReason,
      processing_error: null,
      amount: extraction.amount,
      currency: extraction.currency,
      sender_name: extraction.senderName,
      sender_cuit: extraction.senderCuit,
      receiver_name: extraction.receiverName,
      receiver_alias_or_cbu: extraction.receiverAliasOrCbu,
      operation_id: extraction.operationId,
      wallet_or_bank: extraction.walletOrBank,
      receipt_datetime: extraction.receiptDatetime,
      is_receipt: extraction.isReceipt,
      visual_tampering_flags: flags,
      confidence_score: extraction.confidenceScore,
      raw_ai_json: rawResponse,
      duplicate_of_receipt_id: decision.duplicateOfReceiptId,
      updated_at: updatedAt,
    }

    if (decision.status === 'approved') {
      const eventId = receipt.capi_event_id ?? `wacrm:receipt:${receipt.id}`
      baseUpdate.capi_event_id = eventId
      baseUpdate.capi_event_time = receipt.capi_event_time ?? updatedAt
      baseUpdate.capi_next_attempt_at = updatedAt
      baseUpdate.capi_permanent_error = false
    }

    const { data: updated, error: updateErr } = await db
      .from('payment_receipts')
      .update(baseUpdate)
      .eq('id', receipt.id)
      .eq('account_id', args.accountId)
      .select('*')
      .single()

    if (updateErr || !updated) {
      if (updateErr && isUniqueViolation(updateErr) && extraction.operationId) {
        const { data: conflictRows } = await db
          .from('payment_receipts')
          .select('id')
          .eq('account_id', args.accountId)
          .eq('operation_id', extraction.operationId)
          .neq('id', receipt.id)
          .in('status', [...BLOCKING_OPERATION_STATUSES])
          .limit(1)
        const conflictId = Array.isArray(conflictRows)
          ? ((conflictRows[0] as { id?: string } | undefined)?.id ?? null)
          : null
        const { data: dupUpdated, error: dupErr } = await db
          .from('payment_receipts')
          .update({
            ...baseUpdate,
            status: 'duplicate',
            rejection_reason: 'duplicate_operation',
            duplicate_of_receipt_id: conflictId,
            capi_event_id: receipt.capi_event_id,
            capi_event_time: receipt.capi_event_time,
            capi_next_attempt_at: null,
          })
          .eq('id', receipt.id)
          .eq('account_id', args.accountId)
          .select('*')
          .single()
        if (dupErr || !dupUpdated) {
          throw new PaymentProcessingError(
            'receipt_update_failed',
            dupErr?.message ?? 'No se pudo registrar el duplicado.',
            true,
          )
        }
        return {
          receipt: dupUpdated as PaymentReceiptRow,
          outcome: 'duplicate',
          duplicateOfReceiptId: conflictId,
        }
      }
      throw new PaymentProcessingError(
        'receipt_update_failed',
        updateErr?.message ?? 'No se pudo actualizar el comprobante.',
        true,
      )
    }
    const finalReceipt = updated as PaymentReceiptRow

    // 10. Auto-approved -> attempt CAPI send now; persistent outbox
    // state (capi_next_attempt_at) guarantees recovery if this is
    // interrupted or Meta fails. Meta errors never revert approval.
    if (decision.status === 'approved') {
      try {
        await dispatchReceiptCapi({
          db,
          receiptId: finalReceipt.id,
          accountId: args.accountId,
          now: nowFn,
          fetchImpl: args.fetchImpl,
        })
      } catch (err) {
        console.error(
          '[payments] CAPI dispatch kick failed (left pending for recovery):',
          err instanceof Error ? err.message : err,
        )
      }
    }

    return {
      receipt: finalReceipt,
      outcome: decision.status === 'duplicate' ? 'duplicate' : 'processed',
      duplicateOfReceiptId: decision.duplicateOfReceiptId,
    }
  } catch (err) {
    const failure =
      err instanceof PaymentProcessingError
        ? err
        : new PaymentProcessingError(
            'processing_failed',
            err instanceof Error ? err.message : String(err),
            true,
          )
    await markReceiptError(db, receipt.id, args.accountId, failure.code)
    throw failure
  }
}

// ============================================================
// Persistent job worker
// ============================================================

async function loadReceiptFileForJob(
  db: SupabaseClient,
  accountId: string,
  payload: ReceiptJobPayload,
): Promise<Buffer> {
  const storagePath = payload.storage_path?.trim() || null
  if (storagePath) {
    const bucket = payload.storage_bucket?.trim() || 'chat-media'
    if (bucket !== 'chat-media') {
      throw new PaymentProcessingError('invalid_storage_bucket', 'Bucket no permitido.', false)
    }
    const expectedPrefix = `account-${accountId}/`
    if (
      storagePath.startsWith('/') ||
      storagePath.includes('..') ||
      !storagePath.startsWith(expectedPrefix)
    ) {
      throw new PaymentProcessingError(
        'invalid_storage_path',
        'La ruta de almacenamiento no pertenece a la cuenta.',
        false,
      )
    }
    try {
      const { data, error } = await db.storage
        .from('chat-media')
        .download(storagePath)
      if (!error && data) {
        if (typeof (data as Blob).arrayBuffer === 'function') {
          const ab = await (data as Blob).arrayBuffer()
          return Buffer.from(ab)
        }
        if (Buffer.isBuffer(data)) return data
        if (data instanceof Uint8Array) return Buffer.from(data)
      }
    } catch (err) {
      console.warn(
        '[payments] storage download failed, will try Meta if possible:',
        err instanceof Error ? err.message : err,
      )
    }
    // If no Meta media id fallback exists, surface a retryable error.
    if (!payload.media_id) {
      throw new PaymentProcessingError(
        'media_download_failed',
        'No se pudo descargar el archivo desde Storage.',
        true,
      )
    }
  }

  const mediaId = payload.media_id?.trim()
  if (!mediaId || !isMetaMediaId(mediaId)) {
    throw new PaymentProcessingError(
      'invalid_media',
      'El trabajo no tiene un archivo ni un media id válido.',
      false,
    )
  }

  const waConfig = await resolveAccountLine<{ access_token?: string | null }>(
    db,
    accountId,
    null,
    'id, access_token, status, is_archived, created_at',
  )
  if (!waConfig?.access_token) {
    throw new PaymentProcessingError(
      'whatsapp_config_missing',
      'No se encontró la configuración de WhatsApp de la cuenta.',
      false,
    )
  }
  let accessToken: string
  try {
    accessToken = decrypt(waConfig.access_token as string)
  } catch {
    throw new PaymentProcessingError(
      'token_decryption_failed',
      'No se pudo descifrar el token de WhatsApp.',
      false,
    )
  }

  try {
    const info = await getMediaUrl({ mediaId, accessToken })
    const download = await downloadMedia({
      downloadUrl: info.url,
      accessToken,
      maxBytes: RECEIPT_MAX_BYTES,
    })
    return download.buffer
  } catch (err) {
    if (err instanceof MediaTooLargeError) {
      throw new PaymentProcessingError(
        'file_too_large',
        'El archivo supera el tamaño máximo permitido.',
        false,
      )
    }
    throw new PaymentProcessingError(
      'media_download_failed',
      err instanceof Error ? err.message : 'No se pudo descargar el archivo desde Meta.',
      true,
    )
  }
}

function toProcessingError(err: unknown): PaymentProcessingError {
  if (err instanceof PaymentProcessingError) return err
  if (err instanceof ReceiptVisionError) {
    return new PaymentProcessingError(err.code, err.message, err.retryable)
  }
  if (err instanceof MetaCapiError) {
    return new PaymentProcessingError(err.code, err.message, err.retryable)
  }
  return new PaymentProcessingError(
    'processing_failed',
    err instanceof Error ? err.message : String(err),
    true,
  )
}

export interface ProcessReceiptJobOptions {
  db?: SupabaseClient
  workerId?: string
  leaseSeconds?: number
  now?: () => Date
  analyze?: typeof analyzeReceiptDocument
  fetchImpl?: typeof fetch
}

export interface ProcessJobResult {
  processed: boolean
  jobId: string
  outcome?: string
  receiptId?: string | null
  status?: string
  error?: string
  retryable?: boolean
  reason?: string
}

async function processClaimedReceiptJob(
  db: SupabaseClient,
  job: PaymentReceiptJobRow,
  opts: ProcessReceiptJobOptions = {},
): Promise<ProcessJobResult> {
  const nowFn = opts.now ?? (() => new Date())
  try {
    const payload: ReceiptJobPayload = {
      whatsapp_message_id: job.payload?.whatsapp_message_id ?? null,
      media_id: job.payload?.media_id ?? null,
      media_url: job.payload?.media_url ?? null,
      storage_path: job.payload?.storage_path ?? null,
      storage_bucket: job.payload?.storage_bucket ?? null,
      mime_type: job.payload?.mime_type ?? null,
      file_name: job.payload?.file_name ?? null,
      message_timestamp: job.payload?.message_timestamp ?? null,
      ctwa_clid: job.payload?.ctwa_clid ?? null,
      waba_id: job.payload?.waba_id ?? null,
    }
    const buffer = await loadReceiptFileForJob(db, job.account_id, payload)
    const file = validateReceiptFile(buffer, payload.mime_type)
    const hash = sha256Hex(buffer)

    const result = await processReceiptFile({
      db,
      accountId: job.account_id,
      conversationId: job.conversation_id,
      contactId: job.contact_id,
      messageId: job.message_id,
      imageSha256: hash,
      buffer,
      mimeType: file.mimeType,
      mediaUrl: payload.media_url,
      storagePath: payload.storage_path,
      ctwaClid: cleanCtwaClid(payload.ctwa_clid),
      wabaId: payload.waba_id,
      fileSizeBytes: file.sizeBytes,
      fileName: payload.file_name,
      now: nowFn,
      analyze: opts.analyze,
      fetchImpl: opts.fetchImpl,
    })

    await db
      .from('payment_receipt_jobs')
      .update({
        status: 'completed',
        receipt_id: result.receipt.id,
        result: {
          outcome: result.outcome,
          receipt_id: result.receipt.id,
          receipt_status: result.receipt.status,
          duplicate_of_receipt_id: result.duplicateOfReceiptId,
        },
        locked_at: null,
        locked_until: null,
        lease_owner: null,
        last_error: null,
        updated_at: nowIso(nowFn),
      })
      .eq('id', job.id)
      .eq('account_id', job.account_id)

    return {
      processed: true,
      jobId: job.id,
      outcome: result.outcome,
      receiptId: result.receipt.id,
      status: result.receipt.status,
    }
  } catch (err) {
    const failure = toProcessingError(err)
    const exhausted = (job.attempts ?? 0) >= (job.max_attempts ?? 0)
    const shouldRetry = failure.retryable && !exhausted
    const availableAt = shouldRetry
      ? new Date(nowFn().getTime() + backoffMs(job.attempts ?? 1)).toISOString()
      : job.available_at
    await db
      .from('payment_receipt_jobs')
      .update({
        status: shouldRetry ? 'pending' : 'failed',
        available_at: availableAt,
        locked_at: null,
        locked_until: null,
        lease_owner: null,
        last_error: `${failure.code}: ${failure.message}`.slice(0, 500),
        updated_at: nowIso(nowFn),
      })
      .eq('id', job.id)
      .eq('account_id', job.account_id)

    return {
      processed: false,
      jobId: job.id,
      error: failure.code,
      retryable: shouldRetry,
      status: shouldRetry ? 'pending' : 'failed',
    }
  }
}

/**
 * Kick one job by id (from the webhook `after()` callback). Claims the
 * row atomically; if another worker already holds it this is a no-op.
 */
export async function processReceiptJob(
  jobId: string,
  opts: ProcessReceiptJobOptions = {},
): Promise<ProcessJobResult> {
  const db = opts.db ?? supabaseAdmin()
  const workerId = opts.workerId ?? `webhook:${process.pid}:${crypto.randomUUID()}`
  const leaseSeconds = opts.leaseSeconds ?? 90
  const { data, error } = await db.rpc('claim_payment_receipt_job', {
    p_job_id: jobId,
    p_lease_seconds: leaseSeconds,
    p_worker_id: workerId,
  })
  if (error) {
    console.error('[payments] claim_payment_receipt_job failed:', error.message)
    return { processed: false, jobId, reason: 'claim_error', error: 'claim_error' }
  }
  const job = firstRow<PaymentReceiptJobRow>(data)
  if (!job) {
    return { processed: false, jobId, reason: 'not_claimed' }
  }
  return processClaimedReceiptJob(db, job, opts)
}

export interface ProcessDueJobsResult {
  claimed: number
  processed: number
  failed: number
  retried: number
  results: ProcessJobResult[]
}

/**
 * Drain due/stale jobs. Called by the protected payments cron route.
 */
export async function processDueReceiptJobs(
  opts: ProcessReceiptJobOptions & { limit?: number } = {},
): Promise<ProcessDueJobsResult> {
  const db = opts.db ?? supabaseAdmin()
  const workerId = opts.workerId ?? `cron:${process.pid}:${crypto.randomUUID()}`
  const leaseSeconds = opts.leaseSeconds ?? 90
  const limit = opts.limit ?? 20

  // Reap stale running jobs that exhausted their attempts so they do
  // not stay visually 'running' forever.
  try {
    await db.rpc('reap_exhausted_payment_receipt_jobs', {})
  } catch {
    // Function may not exist in mocked/older environments; non-fatal.
  }

  const { data, error } = await db.rpc('claim_payment_receipt_jobs', {
    p_limit: limit,
    p_lease_seconds: leaseSeconds,
    p_worker_id: workerId,
  })
  if (error) {
    console.error('[payments] claim_payment_receipt_jobs failed:', error.message)
    throw new PaymentProcessingError('claim_jobs_failed', error.message, true)
  }
  const jobs = rowsOf<PaymentReceiptJobRow>(data)
  const results: ProcessJobResult[] = []
  for (const job of jobs) {
    results.push(await processClaimedReceiptJob(db, job, opts))
  }
  return {
    claimed: jobs.length,
    processed: results.filter((r) => r.processed).length,
    failed: results.filter((r) => !r.processed && r.status === 'failed').length,
    retried: results.filter((r) => !r.processed && r.status === 'pending').length,
    results,
  }
}

// ============================================================
// Meta CAPI dispatch / outbox recovery
// ============================================================

export interface ReceiptCapiDispatchOptions {
  db?: SupabaseClient
  now?: () => Date
  fetchImpl?: typeof fetch
}

export interface ReceiptCapiResult {
  sent: boolean
  skipped?: boolean
  reason?: string
  receiptId: string
  eventsReceived?: number
  error?: string
  retryable?: boolean
  permanent?: boolean
}

function extractReferralCtwaClid(referralSource: unknown): string | null {
  if (!referralSource || typeof referralSource !== 'object') return null
  const raw = (referralSource as { ctwa_clid?: unknown }).ctwa_clid
  return typeof raw === 'string' ? cleanCtwaClid(raw) : null
}

async function persistCapiFailure(
  db: SupabaseClient,
  receipt: PaymentReceiptRow,
  err: MetaCapiError,
  nowFn: () => Date,
): Promise<{ retryable: boolean; permanent: boolean }> {
  const now = nowFn()
  const attempts = Number(receipt.capi_attempts ?? 0)
  const canRetry = err.retryable && attempts < MAX_CAPI_ATTEMPTS
  const permanent = !canRetry
  const nextAt = canRetry
    ? new Date(now.getTime() + backoffMs(attempts, 60_000, 60 * 60 * 1000)).toISOString()
    : null
  const safeMessage = (err.message || err.code).slice(0, 500)
  const errorResponse = {
    error: {
      code: err.code,
      message: safeMessage,
      http_status: err.httpStatus,
      meta_code: err.metaCode,
      meta_subcode: err.metaSubcode,
      fbtrace_id: err.fbtraceId,
      retryable: canRetry,
      permanent,
    },
  }
  await db
    .from('payment_receipts')
    .update({
      capi_response: errorResponse,
      capi_last_error: `${err.code}: ${safeMessage}`.slice(0, 500),
      capi_locked_until: null,
      capi_next_attempt_at: nextAt,
      capi_permanent_error: permanent,
      updated_at: now.toISOString(),
    })
    .eq('id', receipt.id)
    .eq('account_id', receipt.account_id)
  return { retryable: canRetry, permanent }
}

async function sendClaimedReceiptCapi(
  db: SupabaseClient,
  receipt: PaymentReceiptRow,
  opts: { now?: () => Date; fetchImpl?: typeof fetch } = {},
): Promise<ReceiptCapiResult> {
  const nowFn = opts.now ?? (() => new Date())
  try {
    const config = await loadConfigRow(db, receipt.account_id)
    if (!config) {
      throw new MetaCapiError('invalid_config', 'La cuenta no tiene configuración CAPI.', {
        retryable: false,
      })
    }
    if (!config.enabled) {
      throw new MetaCapiError('invalid_config', 'La integración CAPI está deshabilitada.', {
        retryable: false,
      })
    }
    if (!config.dataset_id) {
      throw new MetaCapiError('invalid_config', 'Falta el Dataset ID de Meta.', {
        retryable: false,
      })
    }
    if (!config.access_token_encrypted) {
      throw new MetaCapiError('invalid_config', 'Falta el token de acceso de Meta.', {
        retryable: false,
      })
    }
    let accessToken: string
    try {
      accessToken = decrypt(config.access_token_encrypted)
    } catch {
      throw new MetaCapiError(
        'invalid_config',
        'No se pudo descifrar el token de Meta. Volvé a cargarlo.',
        { retryable: false },
      )
    }

    const waConfig = await resolveAccountLine<{
      waba_id?: string | null
      phone_number_id?: string | null
    }>(
      db,
      receipt.account_id,
      null,
      'id, waba_id, phone_number_id, status, is_archived, created_at',
    )
    const { data: contact } = await db
      .from('contacts')
      .select('phone, referral_source')
      .eq('id', receipt.contact_id)
      .eq('account_id', receipt.account_id)
      .maybeSingle()

    const wabaId =
      receipt.waba_id?.trim() ||
      (typeof waConfig?.waba_id === 'string' ? waConfig.waba_id : null)
    const ctwaClid =
      cleanCtwaClid(receipt.ctwa_clid) ??
      extractReferralCtwaClid(contact?.referral_source)

    const eventId = receipt.capi_event_id ?? `wacrm:receipt:${receipt.id}`
    const eventTime = receipt.capi_event_time
      ? new Date(receipt.capi_event_time)
      : nowFn()

    const value = Number(receipt.amount)
    const currency = receipt.currency ?? config.default_currency

    const result = await sendPurchaseEvent({
      datasetId: config.dataset_id,
      accessToken,
      testEventCode: config.test_event_code,
      eventId,
      eventTime,
      value,
      currency,
      wabaId,
      ctwaClid,
      phone: typeof contact?.phone === 'string' ? contact.phone : null,
      phoneNumberId:
        typeof waConfig?.phone_number_id === 'string'
          ? waConfig.phone_number_id
          : null,
      fetchImpl: opts.fetchImpl,
    })

    const sentAt = nowIso(nowFn)
    await db
      .from('payment_receipts')
      .update({
        capi_event_id: eventId,
        capi_sent: true,
        capi_sent_at: sentAt,
        capi_response: result.response,
        capi_last_error: null,
        capi_locked_until: null,
        capi_next_attempt_at: null,
        capi_permanent_error: false,
        updated_at: sentAt,
      })
      .eq('id', receipt.id)
      .eq('account_id', receipt.account_id)

    return {
      sent: true,
      receiptId: receipt.id,
      eventsReceived: result.eventsReceived,
    }
  } catch (err) {
    const capiErr =
      err instanceof MetaCapiError
        ? err
        : new MetaCapiError(
            'provider_error',
            err instanceof Error ? err.message : String(err),
            { retryable: true },
          )
    const state = await persistCapiFailure(db, receipt, capiErr, nowFn)
    return {
      sent: false,
      receiptId: receipt.id,
      error: capiErr.code,
      retryable: state.retryable,
      permanent: state.permanent,
    }
  }
}

/**
 * Claim and send one approved receipt's Purchase event. Safe against
 * concurrent callers (atomic lease) and retries (stable event id +
 * capi_sent guard in SQL).
 */
export async function dispatchReceiptCapi(args: {
  db?: SupabaseClient
  receiptId: string
  accountId?: string
  now?: () => Date
  fetchImpl?: typeof fetch
  leaseSeconds?: number
}): Promise<ReceiptCapiResult> {
  const db = args.db ?? supabaseAdmin()
  const { data, error } = await db.rpc('claim_receipt_for_capi', {
    p_receipt_id: args.receiptId,
    p_lease_seconds: args.leaseSeconds ?? 90,
  })
  if (error) {
    console.error('[payments] claim_receipt_for_capi failed:', error.message)
    return {
      sent: false,
      skipped: true,
      reason: 'claim_error',
      error: 'claim_error',
      receiptId: args.receiptId,
    }
  }
  const receipt = firstRow<PaymentReceiptRow>(data)
  if (!receipt) {
    return {
      sent: false,
      skipped: true,
      reason: 'not_claimed',
      receiptId: args.receiptId,
    }
  }
  if (args.accountId && receipt.account_id !== args.accountId) {
    // Should never happen because callers scope by account; release lease.
    await db
      .from('payment_receipts')
      .update({
        capi_locked_until: null,
        updated_at: nowIso(args.now ?? (() => new Date())),
      })
      .eq('id', receipt.id)
      .eq('account_id', receipt.account_id)
    return {
      sent: false,
      skipped: true,
      reason: 'account_mismatch',
      receiptId: args.receiptId,
    }
  }
  return sendClaimedReceiptCapi(db, receipt, {
    now: args.now,
    fetchImpl: args.fetchImpl,
  })
}

export async function processDueCapiSends(
  opts: ReceiptCapiDispatchOptions & { limit?: number; leaseSeconds?: number } = {},
): Promise<{ claimed: number; sent: number; failed: number; results: ReceiptCapiResult[] }> {
  const db = opts.db ?? supabaseAdmin()
  const { data, error } = await db.rpc('claim_due_capi_receipts', {
    p_limit: opts.limit ?? 20,
    p_lease_seconds: opts.leaseSeconds ?? 90,
  })
  if (error) {
    console.error('[payments] claim_due_capi_receipts failed:', error.message)
    throw new PaymentProcessingError('claim_capi_failed', error.message, true)
  }
  const receipts = rowsOf<PaymentReceiptRow>(data)
  const results: ReceiptCapiResult[] = []
  for (const receipt of receipts) {
    results.push(
      await sendClaimedReceiptCapi(db, receipt, {
        now: opts.now,
        fetchImpl: opts.fetchImpl,
      }),
    )
  }
  return {
    claimed: receipts.length,
    sent: results.filter((r) => r.sent).length,
    failed: results.filter((r) => !r.sent).length,
    results,
  }
}
