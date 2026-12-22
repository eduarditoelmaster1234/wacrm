import { beforeEach, describe, expect, it } from 'vitest'
import { FakeDb, makeReceiptConfig } from './__test-helpers__/fake-db'
import { maybeEnqueueReceiptFromWebhook } from './receipt-intake'

const fakeDb = new FakeDb()

function baseArgs(overrides: Record<string, unknown> = {}) {
  return {
    db: fakeDb as unknown as Parameters<typeof maybeEnqueueReceiptFromWebhook>[0]['db'],
    accountId: 'acc-1',
    conversationId: 'conv-1',
    contactId: 'contact-1',
    messageDbId: 'msg-db-1',
    whatsappMessageId: 'wamid.1',
    messageType: 'image',
    mediaId: 'media-1',
    mediaUrl: '/api/media/chat-media/account-acc-1/inbound/photo.jpg',
    mediaType: 'image/jpeg',
    fileName: null,
    messageTimestamp: '1700000000',
    messageReferral: { ctwa_clid: 'ctwa-from-message' },
    contactReferralSource: null,
    wabaId: 'waba-123',
    ...overrides,
  }
}

beforeEach(() => {
  fakeDb.reset()
  fakeDb.seed('meta_capi_configs', [makeReceiptConfig({ enabled: true })])
})

describe('maybeEnqueueReceiptFromWebhook', () => {
  it('creates a persistent job for a supported image and snapshots attribution', async () => {
    const result = await maybeEnqueueReceiptFromWebhook(baseArgs())
    expect(result).toMatchObject({
      created: true,
      shouldProcess: true,
      reason: null,
    })
    expect(result.jobId).toBeTruthy()
    const job = fakeDb.rows('payment_receipt_jobs')[0]
    expect(job).toMatchObject({
      account_id: 'acc-1',
      kind: 'process_receipt',
      dedupe_key: 'wamid.1',
      conversation_id: 'conv-1',
      contact_id: 'contact-1',
      message_id: 'msg-db-1',
      status: 'pending',
    })
    expect(job.payload).toEqual({
      whatsapp_message_id: 'wamid.1',
      media_id: 'media-1',
      media_url: '/api/media/chat-media/account-acc-1/inbound/photo.jpg',
      storage_path: 'account-acc-1/inbound/photo.jpg',
      storage_bucket: 'chat-media',
      mime_type: 'image/jpeg',
      file_name: null,
      message_timestamp: '1700000000',
      ctwa_clid: 'ctwa-from-message',
      waba_id: 'waba-123',
    })
  })

  it('accepts a compatible PDF document', async () => {
    const result = await maybeEnqueueReceiptFromWebhook(
      baseArgs({
        messageType: 'document',
        mediaType: 'application/pdf',
        fileName: 'transferencia.pdf',
        whatsappMessageId: 'wamid.pdf',
        messageDbId: 'msg-db-pdf',
      }),
    )
    expect(result.created).toBe(true)
    expect(fakeDb.rows('payment_receipt_jobs')[0].payload).toMatchObject({
      mime_type: 'application/pdf',
      file_name: 'transferencia.pdf',
    })
  })

  it('does not enqueue non-compatible documents or image types', async () => {
    const docx = await maybeEnqueueReceiptFromWebhook(
      baseArgs({
        messageType: 'document',
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        fileName: 'contrato.docx',
      }),
    )
    expect(docx.jobId).toBeNull()
    expect(docx.reason).toBe('unsupported_media')

    const gif = await maybeEnqueueReceiptFromWebhook(
      baseArgs({ mediaType: 'image/gif' }),
    )
    expect(gif.jobId).toBeNull()

    const pdfWithWrongExtension = await maybeEnqueueReceiptFromWebhook(
      baseArgs({
        messageType: 'document',
        mediaType: 'application/pdf',
        fileName: 'malware.exe',
      }),
    )
    expect(pdfWithWrongExtension.jobId).toBeNull()
    expect(fakeDb.rows('payment_receipt_jobs')).toHaveLength(0)
  })

  it('does nothing when the account feature is disabled', async () => {
    fakeDb.rows('meta_capi_configs')[0].enabled = false
    const result = await maybeEnqueueReceiptFromWebhook(baseArgs())
    expect(result).toMatchObject({ jobId: null, reason: 'disabled' })
    expect(fakeDb.rows('payment_receipt_jobs')).toHaveLength(0)
  })

  it('does nothing when no config row exists', async () => {
    fakeDb.tables.meta_capi_configs = []
    const result = await maybeEnqueueReceiptFromWebhook(baseArgs())
    expect(result).toMatchObject({ jobId: null, reason: 'disabled' })
  })

  it('does not enqueue for legacy providers or accounts without an Anthropic API key', async () => {
    const config = fakeDb.rows('meta_capi_configs')[0]
    for (const legacyProvider of ['platform_default', 'gemini', 'openai']) {
      config.ai_provider = legacyProvider
      const legacy = await maybeEnqueueReceiptFromWebhook(baseArgs())
      expect(legacy).toMatchObject({ jobId: null, reason: 'ai_not_configured' })
    }

    config.ai_provider = 'anthropic'
    config.ai_api_key_encrypted = null
    const noKey = await maybeEnqueueReceiptFromWebhook(baseArgs())
    expect(noKey).toMatchObject({ jobId: null, reason: 'ai_not_configured' })
    expect(fakeDb.rows('payment_receipt_jobs')).toHaveLength(0)

    config.ai_api_key_encrypted = 'seed-ai-key'
    const anthropic = await maybeEnqueueReceiptFromWebhook(baseArgs())
    expect(anthropic.created).toBe(true)
  })

  it('is idempotent for a redelivery of the same WhatsApp message', async () => {
    const first = await maybeEnqueueReceiptFromWebhook(baseArgs())
    const second = await maybeEnqueueReceiptFromWebhook(baseArgs())
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.jobId).toBe(first.jobId)
    expect(second.reason).toBe('already_exists')
    expect(fakeDb.rows('payment_receipt_jobs')).toHaveLength(1)
  })

  it('prefers the current message referral ctwa_clid and falls back to the same contact first-touch', async () => {
    await maybeEnqueueReceiptFromWebhook(
      baseArgs({
        whatsappMessageId: 'wamid.msg-ref',
        messageDbId: 'msg-db-ref',
        messageReferral: { ctwa_clid: 'current-clid' },
        contactReferralSource: { ctwa_clid: 'old-contact-clid' },
      }),
    )
    expect(fakeDb.rows('payment_receipt_jobs')[0].payload.ctwa_clid).toBe(
      'current-clid',
    )

    await maybeEnqueueReceiptFromWebhook(
      baseArgs({
        whatsappMessageId: 'wamid.contact-ref',
        messageDbId: 'msg-db-contact-ref',
        messageReferral: null,
        contactReferralSource: { ctwa_clid: 'old-contact-clid' },
      }),
    )
    expect(fakeDb.rows('payment_receipt_jobs')[1].payload.ctwa_clid).toBe(
      'old-contact-clid',
    )
  })

  it('ignores a media path belonging to another account', async () => {
    await maybeEnqueueReceiptFromWebhook(
      baseArgs({
        mediaUrl: '/api/media/chat-media/account-acc-2/inbound/photo.jpg',
      }),
    )
    const job = fakeDb.rows('payment_receipt_jobs')[0]
    expect(job.payload.storage_path).toBeNull()
  })
})
