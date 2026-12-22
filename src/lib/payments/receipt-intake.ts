import type { SupabaseClient } from '@supabase/supabase-js'
import { parseReferral } from '@/lib/contacts/referral-source'
import { parseMediaUrl } from '@/lib/storage/media-ref'
import { cleanCtwaClid } from './meta-capi'
import { isReceiptAiProvider } from './receipt-ai-config'
import { isReceiptCandidate, normalizeMimeType } from './receipt-vision'
import type { ReceiptJobPayload } from './types'

// ============================================================
// Webhook intake helper
//
// Called from the WhatsApp webhook after a new inbound image/PDF
// message has been persisted. It:
//   1. checks the account feature switch (meta_capi_configs.enabled),
//   2. filters compatible media BEFORE creating any job,
//   3. snapshots the ctwa_clid (unhashed) and waba_id without ever
//      storing provider tokens,
//   4. inserts a deduplicated persistent job row.
//
// It NEVER throws: a failure here must not break the shared inbox or
// the webhook's 200 response to Meta.
// ============================================================

export interface MaybeEnqueueReceiptArgs {
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  /** Internal messages.id UUID. */
  messageDbId: string
  whatsappMessageId: string
  messageType: string
  mediaId: string | null
  mediaUrl: string | null
  mediaType: string | null
  fileName: string | null
  messageTimestamp: string | null
  messageReferral: unknown
  contactReferralSource: unknown
  wabaId: string | null
}

export interface MaybeEnqueueReceiptResult {
  jobId: string | null
  created: boolean
  shouldProcess: boolean
  reason: string | null
}

function extractCtwaClid(
  messageReferral: unknown,
  contactReferralSource: unknown,
): string | null {
  // Prefer the current message's referral object (if Meta included it).
  const parsedCurrent = parseReferral(messageReferral)
  const fromCurrent = cleanCtwaClid(parsedCurrent?.ctwa_clid)
  if (fromCurrent) return fromCurrent

  // Otherwise reuse the first-touch referral stored on the same contact
  // (same contact/conversation in WACRM; never another conversation's).
  if (
    contactReferralSource &&
    typeof contactReferralSource === 'object' &&
    !Array.isArray(contactReferralSource)
  ) {
    const raw = (contactReferralSource as { ctwa_clid?: unknown }).ctwa_clid
    if (typeof raw === 'string') return cleanCtwaClid(raw)
  }
  return null
}

function storagePathFromMediaUrl(
  mediaUrl: string | null,
  accountId: string,
): string | null {
  if (!mediaUrl) return null
  const ref = parseMediaUrl(mediaUrl)
  if (
    ref &&
    ref.bucket === 'chat-media' &&
    ref.owner.kind === 'account' &&
    ref.owner.id === accountId.toLowerCase()
  ) {
    return ref.path
  }
  // Fallback for non-UUID test/legacy account ids: require the exact
  // account-folder prefix and reject traversal.
  const prefix = `/api/media/chat-media/account-${accountId}/`
  if (!mediaUrl.startsWith(prefix)) return null
  const path = mediaUrl.slice('/api/media/chat-media/'.length).split(/[?#]/)[0]
  if (!path || path.includes('..') || path.startsWith('/')) return null
  return path
}

export async function maybeEnqueueReceiptFromWebhook(
  args: MaybeEnqueueReceiptArgs,
): Promise<MaybeEnqueueReceiptResult> {
  const none = (reason: string): MaybeEnqueueReceiptResult => ({
    jobId: null,
    created: false,
    shouldProcess: false,
    reason,
  })

  try {
    // Feature must be explicitly enabled and have a valid BYOK AI provider/key.
    let configRow: {
      enabled?: boolean
      ai_provider?: string | null
      ai_api_key_encrypted?: string | null
    } | null = null
    try {
      const { data, error } = await args.db
        .from('meta_capi_configs')
        .select('enabled, ai_provider, ai_api_key_encrypted')
        .eq('account_id', args.accountId)
        .maybeSingle()
      if (error) return none('config_error')
      configRow = data as {
        enabled?: boolean
        ai_provider?: string | null
        ai_api_key_encrypted?: string | null
      } | null
    } catch {
      return none('config_error')
    }
    if (!configRow?.enabled) return none('disabled')
    if (
      !isReceiptAiProvider(configRow.ai_provider) ||
      !configRow.ai_api_key_encrypted
    ) {
      return none('ai_not_configured')
    }

    // Only images and PDF documents are receipt candidates.
    if (!isReceiptCandidate({
      messageType: args.messageType,
      mimeType: args.mediaType,
      fileName: args.fileName,
    })) {
      return none('unsupported_media')
    }
    if (!args.mediaId && !args.mediaUrl) return none('missing_media')

    const normalizedMime = normalizeMimeType(args.mediaType)
    const storagePath = storagePathFromMediaUrl(args.mediaUrl, args.accountId)
    const ctwaClid = extractCtwaClid(
      args.messageReferral,
      args.contactReferralSource,
    )

    const payload: ReceiptJobPayload = {
      whatsapp_message_id: args.whatsappMessageId,
      media_id: args.mediaId,
      media_url: args.mediaUrl,
      storage_path: storagePath,
      storage_bucket: storagePath ? 'chat-media' : null,
      mime_type: normalizedMime,
      file_name: args.fileName,
      message_timestamp: args.messageTimestamp,
      ctwa_clid: ctwaClid,
      waba_id: args.wabaId,
    }

    const dedupeKey = args.whatsappMessageId || args.messageDbId
    const { data: inserted, error: insertError } = await args.db
      .from('payment_receipt_jobs')
      .upsert(
        {
          account_id: args.accountId,
          kind: 'process_receipt',
          dedupe_key: dedupeKey,
          conversation_id: args.conversationId,
          contact_id: args.contactId,
          message_id: args.messageDbId,
          payload,
        },
        {
          onConflict: 'account_id,kind,dedupe_key',
          ignoreDuplicates: true,
        },
      )
      .select('id, status')
      .maybeSingle()

    if (insertError) {
      console.error(
        '[payments] receipt job insert failed:',
        insertError.message,
      )
      return none('insert_failed')
    }

    if (inserted && inserted.id) {
      return {
        jobId: inserted.id as string,
        created: true,
        shouldProcess: true,
        reason: null,
      }
    }

    // Duplicate delivery / existing job: return it idempotently.
    const { data: existing } = await args.db
      .from('payment_receipt_jobs')
      .select('id, status')
      .eq('account_id', args.accountId)
      .eq('kind', 'process_receipt')
      .eq('dedupe_key', dedupeKey)
      .maybeSingle()
    if (!existing?.id) return none('duplicate_lookup_failed')
    const status = existing.status as string
    return {
      jobId: existing.id as string,
      created: false,
      shouldProcess: status === 'pending' || status === 'running',
      reason: 'already_exists',
    }
  } catch (err) {
    console.error(
      '[payments] receipt intake failed:',
      err instanceof Error ? err.message : err,
    )
    return none('error')
  }
}
