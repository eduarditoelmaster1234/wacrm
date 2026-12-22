import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb } from '@/lib/payments/__test-helpers__/fake-db'

const h = vi.hoisted(() => ({
  role: 'viewer' as string | null,
  accountId: 'acc-1',
  db: null as unknown as FakeDb,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => {
  class UnauthorizedError extends Error {
    status = 401
  }
  class ForbiddenError extends Error {
    status = 403
  }
  return {
    UnauthorizedError,
    ForbiddenError,
    requireRole: async () => {
      if (h.role === null) throw new UnauthorizedError()
      return {
        supabase: h.db,
        userId: 'user-1',
        accountId: h.accountId,
        role: h.role,
        account: { id: h.accountId, name: 'Acme' },
      }
    },
    toErrorResponse: (err: unknown) => ({
      body: { error: (err as Error).message },
      status: (err as { status?: number }).status ?? 500,
    }),
  }
})

import { GET } from './route'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TestBody = Record<string, any>

const fakeDb = new FakeDb()
h.db = fakeDb

function receiptRow(overrides: Record<string, unknown> = {}) {
  return {
    id: crypto.randomUUID(),
    account_id: 'acc-1',
    conversation_id: '11111111-1111-4111-8111-111111111111',
    contact_id: '22222222-2222-4222-8222-222222222222',
    message_id: null,
    image_sha256: 'a'.repeat(64),
    media_url: null,
    storage_path: null,
    mime_type: 'image/jpeg',
    file_size_bytes: 100,
    status: 'pending_review',
    rejection_reason: null,
    processing_error: null,
    amount: 100,
    currency: 'ARS',
    sender_name: 'Juan',
    sender_cuit: null,
    receiver_name: 'Casino',
    receiver_alias_or_cbu: 'casino.demo',
    operation_id: 'OP-1',
    wallet_or_bank: 'Mercado Pago',
    receipt_datetime: '2026-12-20T18:30:00.000Z',
    is_receipt: true,
    visual_tampering_flags: [],
    confidence_score: 0.9,
    raw_ai_json: { secret: 'raw-ai-should-not-leak' },
    duplicate_of_receipt_id: null,
    capi_event_id: null,
    capi_sent: false,
    capi_sent_at: null,
    capi_last_error: null,
    capi_permanent_error: false,
    ctwa_clid: 'ctwa-should-not-leak',
    waba_id: 'waba-1',
    reviewed_by: null,
    reviewed_at: null,
    created_at: '2026-12-20T19:00:00.000Z',
    updated_at: '2026-12-20T19:00:00.000Z',
    ...overrides,
  }
}

async function get(url: string) {
  return (await GET(new Request(`http://localhost${url}`))) as unknown as {
    status: number
    body: TestBody
  }
}

beforeEach(() => {
  fakeDb.reset()
  h.role = 'viewer'
  h.accountId = 'acc-1'
})

describe('GET /api/payments/receipts', () => {
  it('returns 401 without a session', async () => {
    h.role = null
    expect((await get('/api/payments/receipts')).status).toBe(401)
  })

  it('lists only the authenticated account and omits raw_ai_json/ctwa_clid', async () => {
    fakeDb.seed('payment_receipts', [
      receiptRow({ id: 'r-1', account_id: 'acc-1' }),
      receiptRow({
        id: 'r-2',
        account_id: 'acc-2',
        image_sha256: 'b'.repeat(64),
      }),
    ])
    const res = await get('/api/payments/receipts')
    expect(res.status).toBe(200)
    expect(res.body.receipts).toHaveLength(1)
    expect(res.body.receipts[0].id).toBe('r-1')
    expect(res.body.receipts[0]).not.toHaveProperty('raw_ai_json')
    expect(res.body.receipts[0]).not.toHaveProperty('ctwa_clid')
    expect(JSON.stringify(res.body)).not.toContain('raw-ai-should-not-leak')
    expect(JSON.stringify(res.body)).not.toContain('ctwa-should-not-leak')
    expect(res.body.pagination).toEqual({ page: 1, limit: 20, total: 1 })
  })

  it('returns an empty list for an account with no receipts', async () => {
    const res = await get('/api/payments/receipts')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      receipts: [],
      pagination: { page: 1, limit: 20, total: 0 },
    })
  })

  it('returns a safe diagnostic code when the payments schema is missing', async () => {
    const original = h.db
    const error = {
      code: 'PGRST205',
      message: "Could not find the table 'public.payment_receipts' in the schema cache",
      details: null,
      hint: null,
    }
    const response = { data: null, error, count: null }
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      range: () => query,
      then: (
        resolve: (value: typeof response) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => Promise.resolve(response).then(resolve, reject),
    }
    h.db = { from: () => query } as unknown as FakeDb
    const logSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await get('/api/payments/receipts')
      expect(res.status).toBe(500)
      expect(res.body).toMatchObject({ code: 'payments_schema_missing' })
      expect(JSON.stringify(res.body)).not.toContain('public.payment_receipts')
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('[payments/receipts] GET list failed'),
        expect.objectContaining({ code: 'PGRST205' }),
      )
    } finally {
      logSpy.mockRestore()
      h.db = original
    }
  })

  it('applies status, conversation, contact, date and pagination filters', async () => {
    fakeDb.seed('payment_receipts', [
      receiptRow({
        id: 'r-match',
        status: 'approved',
        conversation_id: '11111111-1111-4111-8111-111111111111',
        contact_id: '22222222-2222-4222-8222-222222222222',
        created_at: '2026-12-20T10:00:00.000Z',
      }),
      receiptRow({
        id: 'r-old',
        status: 'approved',
        conversation_id: '11111111-1111-4111-8111-111111111111',
        contact_id: '22222222-2222-4222-8222-222222222222',
        image_sha256: 'c'.repeat(64),
        created_at: '2026-12-01T10:00:00.000Z',
      }),
      receiptRow({
        id: 'r-status',
        status: 'pending_review',
        conversation_id: '33333333-3333-4333-8333-333333333333',
        contact_id: '44444444-4444-4444-8444-444444444444',
        image_sha256: 'd'.repeat(64),
        created_at: '2026-12-20T11:00:00.000Z',
      }),
    ])
    const res = await get(
      '/api/payments/receipts?status=approved&conversation_id=11111111-1111-4111-8111-111111111111&contact_id=22222222-2222-4222-8222-222222222222&from=2026-12-15T00:00:00Z&to=2026-12-21T00:00:00Z&page=1&limit=1',
    )
    expect(res.status).toBe(200)
    expect(res.body.receipts).toHaveLength(1)
    expect(res.body.receipts[0].id).toBe('r-match')
    expect(res.body.pagination).toEqual({ page: 1, limit: 1, total: 1 })
  })

  it('rejects invalid filters and parameters', async () => {
    expect((await get('/api/payments/receipts?status=nope')).status).toBe(400)
    expect(
      (await get('/api/payments/receipts?conversation_id=not-a-uuid')).status,
    ).toBe(400)
    expect((await get('/api/payments/receipts?limit=1000')).status).toBe(400)
    expect((await get('/api/payments/receipts?from=bad-date')).status).toBe(400)
    expect(
      (
        await get(
          '/api/payments/receipts?from=2026-12-21T00:00:00Z&to=2026-12-20T00:00:00Z',
        )
      ).status,
    ).toBe(400)
  })
})
