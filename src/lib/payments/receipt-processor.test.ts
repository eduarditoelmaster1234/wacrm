import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { FakeDb, makeReceiptConfig } from './__test-helpers__/fake-db'
import { encrypt } from '@/lib/whatsapp/encryption'
import {
  ReceiptVisionError,
  buildReceiptExtraction,
  receiptVisionResponseSchema,
  sha256Hex,
} from './receipt-vision'
import {
  PaymentProcessingError,
  dispatchReceiptCapi,
  processDueCapiSends,
  processReceiptFile,
  processReceiptJob,
} from './receipt-processor'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])

const h = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => h.db,
}))
const fakeDb = new FakeDb()
h.db = fakeDb
const db = fakeDb as unknown as SupabaseClient

function rawExtraction(overrides: Record<string, unknown> = {}) {
  return {
    is_receipt: true,
    amount: 1500.5,
    currency: 'ARS',
    sender_name: 'Juan Perez',
    sender_cuit: '20-12345678-9',
    receiver_name: 'Casino Demo',
    receiver_alias_or_cbu: 'casino.demo',
    operation_id: 'OP-1',
    wallet_or_bank: 'Mercado Pago',
    receipt_datetime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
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

function makeAnalyze(overrides: Record<string, unknown> = {}) {
  return vi.fn(async () => {
    const raw = receiptVisionResponseSchema.parse(rawExtraction(overrides))
    return {
      extraction: buildReceiptExtraction(raw),
      rawResponse: raw,
    }
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function seedBaseConfig(overrides: Record<string, unknown> = {}) {
  fakeDb.seed(
    'meta_capi_configs',
    [
      makeReceiptConfig({
        account_id: 'acc-1',
        enabled: true,
        dataset_id: '1234567890',
        access_token_encrypted: encrypt('meta-secret-token'),
        approval_mode: 'auto',
        allowed_aliases: ['casino.demo'],
        min_confidence_score: 0.75,
        max_receipt_age_hours: 24,
        ai_provider: 'anthropic',
        ai_api_key_encrypted: encrypt('account-own-key'),
        monthly_receipt_limit: 10,
        receipts_used_this_month: 0,
        ...overrides,
      }),
    ],
  )
  fakeDb.seed('whatsapp_config', [
    {
      id: 'wa-1',
      account_id: 'acc-1',
      waba_id: 'waba-123',
      phone_number_id: 'pn-1',
      access_token: encrypt('wa-token'),
    },
  ])
  fakeDb.seed('contacts', [
    {
      id: 'contact-1',
      account_id: 'acc-1',
      phone: '+54 9 11 5555-2222',
      referral_source: null,
    },
  ])
}

function baseFileArgs(overrides: Record<string, unknown> = {}) {
  return {
    db,
    accountId: 'acc-1',
    conversationId: 'conv-1',
    contactId: 'contact-1',
    messageId: 'msg-1',
    imageSha256: sha256Hex(JPEG),
    buffer: JPEG,
    mimeType: 'image/jpeg',
    mediaUrl: null,
    storagePath: null,
    ctwaClid: 'ctwa-unhashed-id',
    wabaId: 'waba-123',
    fileSizeBytes: JPEG.length,
    analyze: makeAnalyze(),
    fetchImpl: vi.fn(async () =>
      jsonResponse({ events_received: 1, fbtrace_id: 'trace' }),
    ) as unknown as typeof fetch,
    ...overrides,
  }
}

beforeEach(() => {
  fakeDb.reset()
  seedBaseConfig()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('processReceiptFile — end-to-end rules', () => {
  it('processes, auto-approves and sends a Purchase event once', async () => {
    const args = baseFileArgs()
    const result = await processReceiptFile(args)

    expect(result.outcome).toBe('processed')
    expect(result.receipt.status).toBe('approved')
    expect(result.receipt.amount).toBe(1500.5)
    expect(result.receipt.operation_id).toBe('OP-1')
    expect(result.receipt.capi_event_id).toBe(`wacrm:receipt:${result.receipt.id}`)
    expect(result.receipt.capi_event_time).toBeTruthy()
    const savedReceipt = fakeDb.rows('payment_receipts')[0]
    expect(savedReceipt.capi_sent).toBe(true)
    expect(savedReceipt.capi_sent_at).toBeTruthy()
    expect(args.analyze).toHaveBeenCalledTimes(1)

    const config = fakeDb.rows('meta_capi_configs')[0]
    expect(config.receipts_used_this_month).toBe(1)
    expect(
      fakeDb.rpcCalls.filter((c) => c.name === 'reserve_receipt_quota'),
    ).toHaveLength(1)
    expect(args.analyze).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        apiKey: 'test-anthropic-key',
      }),
    )

    const fetchMock = args.fetchImpl as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body.data[0].event_id).toBe(`wacrm:receipt:${result.receipt.id}`)
    expect(body.data[0].user_data.ctwa_clid).toBe('ctwa-unhashed-id')
    expect(body.data[0].user_data.whatsapp_business_account_id).toBe('waba-123')
  })

  it('uses the server-managed key and still consumes the monthly receipt quota', async () => {
    fakeDb.reset()
    seedBaseConfig({
      monthly_receipt_limit: 5000,
      receipts_used_this_month: 0,
    })
    const analyze = vi.fn(async (args: { apiKey: string }) => {
      expect(args.apiKey).toBe('test-anthropic-key')
      const raw = receiptVisionResponseSchema.parse(rawExtraction())
      return {
        extraction: buildReceiptExtraction(raw),
        rawResponse: raw,
      }
    })
    const result = await processReceiptFile(
      baseFileArgs({ analyze, fetchImpl: vi.fn(async () => jsonResponse({ events_received: 1 })) as unknown as typeof fetch }),
    )
    expect(result.receipt.status).toBe('approved')
    expect(
      fakeDb.rpcCalls.filter((c) => c.name === 'reserve_receipt_quota'),
    ).toHaveLength(1)
    expect(fakeDb.rows('meta_capi_configs')[0].receipts_used_this_month).toBe(1)
  })

  it('ignores legacy provider/key columns and uses the global Anthropic key', async () => {
    fakeDb.reset()
    seedBaseConfig({
      ai_provider: 'platform_default',
      ai_model: null,
      ai_api_key_encrypted: null,
    })
    const analyze = makeAnalyze()
    const result = await processReceiptFile(
      baseFileArgs({
        analyze,
        fetchImpl: vi.fn(async () => jsonResponse({ events_received: 1 })) as unknown as typeof fetch,
      }),
    )
    expect(result.receipt.status).toBe('approved')
    expect(analyze).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        apiKey: 'test-anthropic-key',
      }),
    )
    expect(
      fakeDb.rpcCalls.filter((c) => c.name === 'reserve_receipt_quota'),
    ).toHaveLength(1)
    expect(fakeDb.rows('meta_capi_configs')[0].receipts_used_this_month).toBe(1)
  })

  it('fails with provider_not_configured without consuming quota when the server key is missing', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    fakeDb.reset()
    seedBaseConfig({
      ai_provider: 'anthropic',
      ai_api_key_encrypted: encrypt('legacy-account-key'),
    })
    const analyze = makeAnalyze()
    await expect(
      processReceiptFile(baseFileArgs({ analyze })),
    ).rejects.toMatchObject({ code: 'provider_not_configured', retryable: false })
    expect(analyze).not.toHaveBeenCalled()
    expect(
      fakeDb.rpcCalls.filter((c) => c.name === 'reserve_receipt_quota'),
    ).toHaveLength(0)
    expect(fakeDb.rows('payment_receipts')[0]).toMatchObject({
      status: 'error',
      processing_error: 'provider_not_configured',
    })
  })

  it('ignores a legacy stored ai_model and uses the fixed Anthropic model', async () => {
    fakeDb.reset()
    seedBaseConfig({
      ai_provider: 'anthropic',
      ai_model: 'claude-old-custom',
      ai_api_key_encrypted: encrypt('anthropic-own-key'),
    })
    const analyze = makeAnalyze()
    const result = await processReceiptFile(
      baseFileArgs({ analyze, fetchImpl: vi.fn(async () => jsonResponse({ events_received: 1 })) as unknown as typeof fetch }),
    )
    expect(result.receipt.status).toBe('approved')
    expect(analyze).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        apiKey: 'test-anthropic-key',
      }),
    )
  })

  it('ignores legacy gemini and openai columns and still processes with Anthropic', async () => {
    for (const legacyProvider of ['gemini', 'openai']) {
      fakeDb.reset()
      seedBaseConfig({
        ai_provider: legacyProvider,
        ai_model: `${legacyProvider}-legacy`,
        ai_api_key_encrypted: encrypt(`${legacyProvider}-old-key`),
      })
      const analyze = makeAnalyze()
      const result = await processReceiptFile(
        baseFileArgs({
          analyze,
          fetchImpl: vi.fn(async () => jsonResponse({ events_received: 1 })) as unknown as typeof fetch,
        }),
      )
      expect(result.receipt.status).toBe('approved')
      expect(analyze).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'anthropic',
          model: 'claude-haiku-5-5',
          apiKey: 'test-anthropic-key',
        }),
      )
    }
  })

  it('enforces the 5,000 monthly quota and blocks before the AI call', async () => {
    fakeDb.reset()
    seedBaseConfig({
      monthly_receipt_limit: 5000,
      receipts_used_this_month: 5000,
      quota_reset_at: new Date(Date.now() + 86_400_000).toISOString(),
    })
    const analyze = makeAnalyze()
    await expect(
      processReceiptFile(baseFileArgs({ analyze })),
    ).rejects.toMatchObject({ code: 'quota_exceeded', retryable: false })
    expect(analyze).not.toHaveBeenCalled()
    expect(fakeDb.rows('meta_capi_configs')[0].receipts_used_this_month).toBe(5000)
  })

  it('fails with quota_exceeded before calling AI when the monthly cap is exhausted', async () => {
    fakeDb.reset()
    seedBaseConfig({
      monthly_receipt_limit: 1,
      receipts_used_this_month: 1,
      quota_reset_at: new Date(Date.now() + 86_400_000).toISOString(),
    })
    const analyze = makeAnalyze()
    await expect(
      processReceiptFile(baseFileArgs({ analyze })),
    ).rejects.toMatchObject({ code: 'quota_exceeded', retryable: false })
    expect(analyze).not.toHaveBeenCalled()
    expect(fakeDb.rows('payment_receipts')[0]).toMatchObject({
      status: 'error',
      processing_error: 'quota_exceeded',
    })
  })

  it('does not consume quota or call AI when the file fails preflight validation', async () => {
    const analyze = makeAnalyze()
    await expect(
      processReceiptFile(
        baseFileArgs({
          buffer: Buffer.from('<html>not an image</html>'),
          mimeType: 'image/jpeg',
          analyze,
        }),
      ),
    ).rejects.toMatchObject({ code: 'unsupported_file_type' })
    expect(analyze).not.toHaveBeenCalled()
    expect(
      fakeDb.rpcCalls.filter((c) => c.name === 'reserve_receipt_quota'),
    ).toHaveLength(0)
    expect(fakeDb.rows('meta_capi_configs')[0].receipts_used_this_month).toBe(0)
    expect(fakeDb.rows('payment_receipts')).toHaveLength(0)
  })

  it('never lets two concurrent requests exceed the last monthly credit', async () => {
    fakeDb.reset()
    seedBaseConfig({ monthly_receipt_limit: 1, receipts_used_this_month: 0 })
    const analyze = makeAnalyze()
    const bufferA = JPEG
    const bufferB = Buffer.concat([JPEG, Buffer.from([1])])
    const results = await Promise.allSettled([
      processReceiptFile(
        baseFileArgs({
          messageId: 'msg-a',
          imageSha256: sha256Hex(bufferA),
          buffer: bufferA,
          analyze,
          fetchImpl: vi.fn(async () => jsonResponse({ events_received: 1 })) as unknown as typeof fetch,
        }),
      ),
      processReceiptFile(
        baseFileArgs({
          messageId: 'msg-b',
          imageSha256: sha256Hex(bufferB),
          buffer: bufferB,
          analyze,
          fetchImpl: vi.fn(async () => jsonResponse({ events_received: 1 })) as unknown as typeof fetch,
        }),
      ),
    ])
    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason).toBeInstanceOf(PaymentProcessingError)
    expect((rejected[0].reason as PaymentProcessingError).code).toBe('quota_exceeded')
    expect(analyze).toHaveBeenCalledTimes(1)
    expect(fakeDb.rows('meta_capi_configs')[0].receipts_used_this_month).toBe(1)
  })

  it('detects a binary duplicate by SHA-256 without calling AI or consuming quota', async () => {
    fakeDb.seed('payment_receipts', [
      {
        id: 'receipt-original',
        account_id: 'acc-1',
        conversation_id: 'conv-orig',
        contact_id: 'contact-1',
        message_id: 'msg-orig',
        image_sha256: sha256Hex(JPEG),
        status: 'approved',
        amount: 1500.5,
        currency: 'ARS',
        operation_id: 'OP-ORIG',
        is_receipt: true,
        visual_tampering_flags: [],
        confidence_score: 0.95,
        capi_sent: false,
        capi_attempts: 0,
        capi_permanent_error: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ])
    const analyze = makeAnalyze()
    const result = await processReceiptFile(
      baseFileArgs({ messageId: 'msg-dup', analyze }),
    )
    expect(result.outcome).toBe('duplicate')
    expect(result.duplicateOfReceiptId).toBe('receipt-original')
    expect(result.receipt.status).toBe('duplicate')
    expect(result.receipt.image_sha256).toBeNull()
    expect(result.receipt.duplicate_of_receipt_id).toBe('receipt-original')
    expect(analyze).not.toHaveBeenCalled()
    expect(
      fakeDb.rpcCalls.filter((c) => c.name === 'reserve_receipt_quota'),
    ).toHaveLength(0)
  })

  it('handles two concurrent receipts with the same binary hash without duplicate AI calls', async () => {
    const analyze = makeAnalyze()
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const results = await Promise.allSettled([
      processReceiptFile(
        baseFileArgs({
          messageId: 'msg-hash-a',
          analyze,
          fetchImpl: fetchMock as unknown as typeof fetch,
        }),
      ),
      processReceiptFile(
        baseFileArgs({
          messageId: 'msg-hash-b',
          analyze,
          fetchImpl: fetchMock as unknown as typeof fetch,
        }),
      ),
    ])
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
    const outcomes = results.map(
      (r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof processReceiptFile>>>).value,
    )
    expect(outcomes.filter((o) => o.outcome === 'processed')).toHaveLength(1)
    expect(outcomes.filter((o) => o.outcome === 'duplicate')).toHaveLength(1)
    expect(analyze).toHaveBeenCalledTimes(1)
    const rows = fakeDb.rows('payment_receipts')
    expect(rows).toHaveLength(2)
    expect(rows.filter((r) => r.status === 'duplicate')).toHaveLength(1)
  })

  it('detects a duplicate operation_id across different files', async () => {
    fakeDb.seed('payment_receipts', [
      {
        id: 'receipt-op-original',
        account_id: 'acc-1',
        conversation_id: 'conv-orig',
        contact_id: 'contact-1',
        message_id: 'msg-orig',
        image_sha256: 'a'.repeat(64),
        status: 'approved',
        operation_id: 'OP-DUP',
        amount: 1500.5,
        currency: 'ARS',
        is_receipt: true,
        visual_tampering_flags: [],
        confidence_score: 0.95,
        capi_sent: false,
        capi_attempts: 0,
        capi_permanent_error: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ])
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const result = await processReceiptFile(
      baseFileArgs({
        messageId: 'msg-op-dup',
        analyze: makeAnalyze({ operation_id: 'OP-DUP' }),
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    )
    expect(result.receipt.status).toBe('duplicate')
    expect(result.receipt.duplicate_of_receipt_id).toBe('receipt-op-original')
    expect(result.receipt.rejection_reason).toBe('duplicate_operation')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('marks manipulation flags as suspect_fake and sends no CAPI event', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const result = await processReceiptFile(
      baseFileArgs({
        analyze: makeAnalyze({
          visual_tampering_flags: [
            { code: 'editing_artifacts', description: 'Edición visible', severity: 'high' },
          ],
        }),
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    )
    expect(result.receipt.status).toBe('suspect_fake')
    expect(result.receipt.visual_tampering_flags).toEqual(['editing_artifacts'])
    expect(result.receipt.capi_event_id).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps manual approval mode in pending_review', async () => {
    fakeDb.rows('meta_capi_configs')[0].approval_mode = 'manual'
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const result = await processReceiptFile(
      baseFileArgs({ fetchImpl: fetchMock as unknown as typeof fetch }),
    )
    expect(result.receipt.status).toBe('pending_review')
    expect(result.receipt.rejection_reason).toBe('manual_approval_required')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects non-receipt images', async () => {
    const result = await processReceiptFile(
      baseFileArgs({
        analyze: makeAnalyze({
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
        }),
      }),
    )
    expect(result.receipt.status).toBe('rejected')
    expect(result.receipt.rejection_reason).toBe('not_a_receipt')
  })

  it('stores a controlled error on provider failure without creating CAPI work', async () => {
    const analyze = vi.fn(async () => {
      throw new ReceiptVisionError('invalid_key', 'bad key', { retryable: false })
    })
    await expect(
      processReceiptFile(baseFileArgs({ analyze })),
    ).rejects.toMatchObject({ code: 'invalid_key', retryable: false })
    expect(fakeDb.rows('payment_receipts')[0]).toMatchObject({
      status: 'error',
      processing_error: 'invalid_key',
    })
  })
})

describe('persistent job worker', () => {
  function seedJob(overrides: Record<string, unknown> = {}) {
    const path = 'account-acc-1/inbound/receipt.jpg'
    fakeDb.storageFiles.set(path, JPEG)
    fakeDb.seed('payment_receipt_jobs', [
      {
        id: 'job-1',
        account_id: 'acc-1',
        kind: 'process_receipt',
        dedupe_key: 'wamid.1',
        receipt_id: null,
        conversation_id: 'conv-1',
        contact_id: 'contact-1',
        message_id: 'msg-1',
        payload: {
          whatsapp_message_id: 'wamid.1',
          media_id: 'media-1',
          media_url: '/api/media/chat-media/account-acc-1/inbound/receipt.jpg',
          storage_path: path,
          storage_bucket: 'chat-media',
          mime_type: 'image/jpeg',
          file_name: null,
          message_timestamp: '1700000000',
          ctwa_clid: 'ctwa-unhashed-id',
          waba_id: 'waba-123',
        },
        status: 'pending',
        attempts: 0,
        max_attempts: 4,
        available_at: new Date(Date.now() - 1000).toISOString(),
        locked_at: null,
        locked_until: null,
        lease_owner: null,
        last_error: null,
        result: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...overrides,
      },
    ])
  }

  it('processes a stored file job and completes it', async () => {
    seedJob()
    const analyze = makeAnalyze()
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const result = await processReceiptJob('job-1', {
      db,
      analyze,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.processed).toBe(true)
    expect(result.status).toBe('approved')
    expect(fakeDb.rows('payment_receipt_jobs')[0]).toMatchObject({
      status: 'completed',
      receipt_id: result.receiptId,
      last_error: null,
    })
    expect(fakeDb.rows('payment_receipts')).toHaveLength(1)
    expect(analyze).toHaveBeenCalledTimes(1)
  })

  it('prevents two simultaneous workers from processing the same job', async () => {
    seedJob()
    const analyze = makeAnalyze()
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const [first, second] = await Promise.all([
      processReceiptJob('job-1', {
        db,
        analyze,
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
      processReceiptJob('job-1', {
        db,
        analyze,
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ])
    expect([first.processed, second.processed].filter(Boolean)).toHaveLength(1)
    expect([first.reason, second.reason]).toContain('not_claimed')
    expect(analyze).toHaveBeenCalledTimes(1)
    expect(fakeDb.rows('payment_receipts')).toHaveLength(1)
  })

  it('retries transient AI failures and resumes the same receipt', async () => {
    seedJob()
    let attempt = 0
    const analyze = vi.fn(async () => {
      attempt += 1
      if (attempt === 1) {
        throw new ReceiptVisionError('timeout', 'timed out', { retryable: true })
      }
      const raw = receiptVisionResponseSchema.parse(rawExtraction())
      return { extraction: buildReceiptExtraction(raw), rawResponse: raw }
    })
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))

    const first = await processReceiptJob('job-1', {
      db,
      analyze,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(first.processed).toBe(false)
    expect(first.retryable).toBe(true)
    expect(first.status).toBe('pending')
    const job = fakeDb.rows('payment_receipt_jobs')[0]
    expect(job.attempts).toBe(1)
    expect(job.last_error).toContain('timeout')
    const failedReceipt = fakeDb.rows('payment_receipts')[0]
    expect(failedReceipt.status).toBe('error')
    expect(failedReceipt.processing_error).toBe('timeout')

    // Make the retry due and run it.
    job.available_at = new Date(Date.now() - 1000).toISOString()
    const second = await processReceiptJob('job-1', {
      db,
      analyze,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(second.processed).toBe(true)
    expect(second.status).toBe('approved')
    expect(fakeDb.rows('payment_receipts')).toHaveLength(1)
    expect(fakeDb.rows('payment_receipts')[0].id).toBe(failedReceipt.id)
    expect(analyze).toHaveBeenCalledTimes(2)
  })

  it('fails permanently on invalid key without retrying', async () => {
    seedJob()
    const analyze = vi.fn(async () => {
      throw new ReceiptVisionError('invalid_key', 'bad key', { retryable: false })
    })
    const result = await processReceiptJob('job-1', { db, analyze })
    expect(result.processed).toBe(false)
    expect(result.retryable).toBe(false)
    expect(result.status).toBe('failed')
    const job = fakeDb.rows('payment_receipt_jobs')[0]
    expect(job.status).toBe('failed')
    expect(job.last_error).toContain('invalid_key')
  })

  it('rejects cross-account storage paths and never calls AI', async () => {
    seedJob({
      payload: {
        whatsapp_message_id: 'wamid.1',
        media_id: null,
        media_url: null,
        storage_path: 'account-other/inbound/file.jpg',
        storage_bucket: 'chat-media',
        mime_type: 'image/jpeg',
        file_name: null,
        message_timestamp: null,
        ctwa_clid: null,
        waba_id: null,
      },
    })
    const analyze = makeAnalyze()
    const result = await processReceiptJob('job-1', { db, analyze })
    expect(result.processed).toBe(false)
    expect(result.error).toBe('invalid_storage_path')
    expect(analyze).not.toHaveBeenCalled()
  })
})

describe('Meta CAPI outbox dispatch', () => {
  function seedApprovedReceipt(overrides: Record<string, unknown> = {}) {
    fakeDb.seed('payment_receipts', [
      {
        id: 'receipt-capi-1',
        account_id: 'acc-1',
        conversation_id: 'conv-1',
        contact_id: 'contact-1',
        message_id: 'msg-capi-1',
        image_sha256: 'b'.repeat(64),
        status: 'approved',
        amount: 1500.5,
        currency: 'ARS',
        rejection_reason: null,
        processing_error: null,
        is_receipt: true,
        visual_tampering_flags: [],
        confidence_score: 0.95,
        capi_event_id: 'wacrm:receipt:receipt-capi-1',
        capi_event_time: '2026-12-21T12:00:00.000Z',
        capi_sent: false,
        capi_sent_at: null,
        capi_response: null,
        capi_attempts: 0,
        capi_next_attempt_at: null,
        capi_locked_until: null,
        capi_last_error: null,
        capi_permanent_error: false,
        ctwa_clid: 'ctwa-unhashed-id',
        waba_id: 'waba-123',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...overrides,
      },
    ])
  }

  it('retries a 5xx with the same event_id and never reverts approval', async () => {
    seedApprovedReceipt()
    fakeDb.rows('meta_capi_configs')[0].test_event_code = 'TEST99'
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'unavailable' } }, 503))
      .mockResolvedValueOnce(
        jsonResponse({ events_received: 1, fbtrace_id: 'trace-ok' }),
      )

    const first = await processDueCapiSends({
      db,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(first).toMatchObject({ claimed: 1, sent: 0, failed: 1 })
    const receipt = fakeDb.rows('payment_receipts')[0]
    expect(receipt.status).toBe('approved')
    expect(receipt.capi_sent).toBe(false)
    expect(receipt.capi_permanent_error).toBe(false)
    expect(receipt.capi_attempts).toBe(1)
    expect(receipt.capi_next_attempt_at).toBeTruthy()
    expect((receipt.capi_response as { error: { code: string } }).error.code).toBe(
      'provider_unavailable',
    )

    const body1 = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body1.test_event_code).toBe('TEST99')
    expect(body1.data[0].event_id).toBe('wacrm:receipt:receipt-capi-1')
    expect(body1.data[0].user_data.ctwa_clid).toBe('ctwa-unhashed-id')

    // Due again -> success with the same stable event id.
    receipt.capi_next_attempt_at = new Date(Date.now() - 1000).toISOString()
    const second = await processDueCapiSends({
      db,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(second).toMatchObject({ claimed: 1, sent: 1, failed: 0 })
    const saved = fakeDb.rows('payment_receipts')[0]
    expect(saved.status).toBe('approved')
    expect(saved.capi_sent).toBe(true)
    expect(saved.capi_sent_at).toBeTruthy()
    expect(saved.capi_last_error).toBeNull()
    expect(saved.capi_event_id).toBe('wacrm:receipt:receipt-capi-1')
    const body2 = JSON.parse(
      String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body),
    )
    expect(body2.data[0].event_id).toBe('wacrm:receipt:receipt-capi-1')
  })

  it('does not resend an already-sent event', async () => {
    seedApprovedReceipt({ capi_sent: true, capi_sent_at: new Date().toISOString() })
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const result = await processDueCapiSends({
      db,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.claimed).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('marks authentication errors permanent and stops retrying', async () => {
    seedApprovedReceipt()
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        { error: { message: 'Invalid token', code: 190, type: 'OAuthException' } },
        401,
      ),
    )
    const first = await processDueCapiSends({
      db,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(first.sent).toBe(0)
    const receipt = fakeDb.rows('payment_receipts')[0]
    expect(receipt.status).toBe('approved')
    expect(receipt.capi_sent).toBe(false)
    expect(receipt.capi_permanent_error).toBe(true)
    expect((receipt.capi_response as { error: { code: string } }).error.code).toBe(
      'invalid_token',
    )

    const second = await processDueCapiSends({
      db,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(second.claimed).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('handles timeout as retryable and keeps the event pending', async () => {
    seedApprovedReceipt()
    const fetchMock = vi.fn(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
    })
    const result = await processDueCapiSends({
      db,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result.sent).toBe(0)
    const receipt = fakeDb.rows('payment_receipts')[0]
    expect(receipt.capi_sent).toBe(false)
    expect(receipt.capi_permanent_error).toBe(false)
    expect(receipt.capi_next_attempt_at).toBeTruthy()
    expect((receipt.capi_response as { error: { code: string } }).error.code).toBe(
      'timeout',
    )
  })

  it('skips dispatch for receipts that are not approved', async () => {
    seedApprovedReceipt({ id: 'receipt-pending', status: 'pending_review' })
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    const result = await dispatchReceiptCapi({
      db,
      receiptId: 'receipt-pending',
      accountId: 'acc-1',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result).toMatchObject({ sent: false, skipped: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses the contact referral ctwa_clid fallback (same contact) and hashes phone only when needed', async () => {
    seedApprovedReceipt({ ctwa_clid: null })
    fakeDb.rows('contacts')[0].referral_source = { ctwa_clid: 'contact-referral-clid' }
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 1 }))
    await processDueCapiSends({
      db,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body.data[0].user_data).toEqual({
      whatsapp_business_account_id: 'waba-123',
      ctwa_clid: 'contact-referral-clid',
    })
  })
})
