import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb } from '@/lib/payments/__test-helpers__/fake-db'

const h = vi.hoisted(() => ({
  role: 'agent' as string | null,
  userId: 'user-agent',
  accountId: 'acc-1',
  db: null as unknown as FakeDb,
  afterCallbacks: [] as Array<() => Promise<void> | void>,
  dispatch: vi.fn(async (_args: Record<string, unknown>) => ({ sent: true })),
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
  after: (cb: () => Promise<void> | void) => {
    h.afterCallbacks.push(cb)
  },
}))

vi.mock('@/lib/auth/account', () => {
  class UnauthorizedError extends Error {
    status = 401
  }
  class ForbiddenError extends Error {
    status = 403
  }
  const rank: Record<string, number> = { owner: 4, admin: 3, agent: 2, viewer: 1 }
  return {
    UnauthorizedError,
    ForbiddenError,
    requireRole: async (min: string) => {
      if (h.role === null) throw new UnauthorizedError()
      if ((rank[h.role] ?? 0) < (rank[min] ?? 0)) throw new ForbiddenError()
      return {
        supabase: h.db,
        userId: h.userId,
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

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => h.db,
}))

vi.mock('@/lib/payments/receipt-processor', () => ({
  dispatchReceiptCapi: (args: Record<string, unknown>) => h.dispatch(args),
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TestBody = Record<string, any>

const fakeDb = new FakeDb()
h.db = fakeDb

const R1 = '11111111-1111-4111-8111-111111111111'
const R2 = '22222222-2222-4222-8222-222222222222'
const R3 = '33333333-3333-4333-8333-333333333333'
const R4 = '44444444-4444-4444-8444-444444444444'

function receiptRow(overrides: Record<string, unknown> = {}) {
  return {
    id: R1,
    account_id: 'acc-1',
    conversation_id: 'conv-1',
    contact_id: 'contact-1',
    message_id: 'msg-1',
    image_sha256: 'a'.repeat(64),
    media_url: null,
    storage_path: null,
    mime_type: 'image/jpeg',
    file_size_bytes: 100,
    status: 'pending_review',
    rejection_reason: 'manual_approval_required',
    processing_error: null,
    amount: 1500.5,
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
    raw_ai_json: { raw: true },
    duplicate_of_receipt_id: null,
    capi_event_id: null,
    capi_event_time: null,
    capi_sent: false,
    capi_sent_at: null,
    capi_response: null,
    capi_attempts: 0,
    capi_next_attempt_at: null,
    capi_locked_until: null,
    capi_last_error: null,
    capi_permanent_error: false,
    ctwa_clid: 'ctwa-1',
    waba_id: 'waba-1',
    reviewed_by: null,
    reviewed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  }
}

async function review(id: string, body: Record<string, unknown>) {
  const res = await POST(
    new Request(`http://localhost/api/payments/receipts/${id}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )
  return res as unknown as { status: number; body: TestBody }
}

beforeEach(() => {
  __resetRateLimitForTests()
  fakeDb.reset()
  h.role = 'agent'
  h.afterCallbacks = []
  h.dispatch = vi.fn(async () => ({ sent: true }))
})

describe('POST /api/payments/receipts/[id]/review — security', () => {
  it('returns 401 without session and 403 for viewer', async () => {
    fakeDb.seed('payment_receipts', [receiptRow()])
    h.role = null
    expect((await review(R1, { action: 'approve' })).status).toBe(401)
    h.role = 'viewer'
    expect((await review(R1, { action: 'approve' })).status).toBe(403)
  })

  it('returns 404 for a receipt belonging to another account', async () => {
    fakeDb.seed('payment_receipts', [receiptRow({ account_id: 'acc-2' })])
    const res = await review(R1, { action: 'approve' })
    expect(res.status).toBe(404)
  })

  it('rejects account_id tampering in the body and invalid ids', async () => {
    fakeDb.seed('payment_receipts', [receiptRow()])
    expect(
      (await review(R1, { action: 'approve', account_id: 'acc-2' })).status,
    ).toBe(400)
    expect((await review('not-a-uuid', { action: 'approve' })).status).toBe(400)
  })
})

describe('approve', () => {
  it('approves, corrects amount, records reviewer and schedules CAPI with stable event id', async () => {
    fakeDb.seed('payment_receipts', [receiptRow()])
    const res = await review(R1, {
      action: 'approve',
      amount: '2.500,50',
    })
    expect(res.status).toBe(200)
    const row = fakeDb.rows('payment_receipts')[0]
    expect(row.status).toBe('approved')
    expect(row.amount).toBe(2500.5)
    expect(row.reviewed_by).toBe('user-agent')
    expect(row.reviewed_at).toBeTruthy()
    expect(row.rejection_reason).toBeNull()
    expect(row.capi_event_id).toBe(`wacrm:receipt:${R1}`)
    expect(row.capi_event_time).toBeTruthy()
    expect(row.capi_next_attempt_at).toBeTruthy()
    expect(row.capi_permanent_error).toBe(false)
    expect(res.body.receipt).not.toHaveProperty('raw_ai_json')
    expect(res.body.receipt).not.toHaveProperty('ctwa_clid')

    expect(h.afterCallbacks).toHaveLength(1)
    await h.afterCallbacks[0]()
    expect(h.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        db: fakeDb,
        receiptId: R1,
        accountId: 'acc-1',
      }),
    )
  })

  it('prevents double approval', async () => {
    fakeDb.seed('payment_receipts', [receiptRow()])
    const first = await review(R1, { action: 'approve' })
    const second = await review(R1, { action: 'approve' })
    expect(first.status).toBe(200)
    expect(second.status).toBe(409)
    expect(second.body.code).toBe('already_approved')
    expect(h.afterCallbacks).toHaveLength(1)
    expect(fakeDb.rows('payment_receipts')).toHaveLength(1)
  })

  it('prevents two simultaneous approvals from both winning', async () => {
    fakeDb.seed('payment_receipts', [receiptRow()])
    const [a, b] = await Promise.all([
      review(R1, { action: 'approve' }),
      review(R1, { action: 'approve' }),
    ])
    const statuses = [a.status, b.status].sort((x, y) => x - y)
    expect(statuses).toEqual([200, 409])
    expect(h.afterCallbacks).toHaveLength(1)
  })

  it('refuses to approve duplicate/rejected receipts and invalid amounts', async () => {
    fakeDb.seed('payment_receipts', [receiptRow()])
    expect(
      (await review(R1, { action: 'approve', amount: -5 })).status,
    ).toBe(400)
    expect(
      (await review(R1, { action: 'approve', amount: 'abc' })).status,
    ).toBe(400)

    fakeDb.reset()
    fakeDb.seed('payment_receipts', [receiptRow({ status: 'duplicate' })])
    expect((await review(R1, { action: 'approve' })).status).toBe(409)
  })

  it('requires a valid amount when the receipt has none', async () => {
    fakeDb.seed('payment_receipts', [receiptRow({ amount: null })])
    const res = await review(R1, { action: 'approve' })
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('amount_required')
  })
})

describe('reject and retry_capi', () => {
  it('rejects with reviewer audit and never schedules a Purchase event', async () => {
    fakeDb.seed('payment_receipts', [receiptRow()])
    const res = await review(R1, {
      action: 'reject',
      reason: 'Comprobante viejo',
    })
    expect(res.status).toBe(200)
    const row = fakeDb.rows('payment_receipts')[0]
    expect(row.status).toBe('rejected')
    expect(row.rejection_reason).toBe('Comprobante viejo')
    expect(row.reviewed_by).toBe('user-agent')
    expect(row.reviewed_at).toBeTruthy()
    expect(row.capi_event_id).toBeNull()
    expect(row.capi_next_attempt_at).toBeNull()
    expect(h.afterCallbacks).toHaveLength(0)
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('does not reject an already-approved receipt', async () => {
    fakeDb.seed('payment_receipts', [receiptRow({ status: 'approved' })])
    const res = await review(R1, { action: 'reject' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('cannot_reject_approved')
  })

  it('retries CAPI with the same event id and schedules one send', async () => {
    fakeDb.seed('payment_receipts', [
      receiptRow({
        status: 'approved',
        capi_event_id: 'stable-event-id',
        capi_event_time: '2026-12-20T18:30:00.000Z',
        capi_sent: false,
        capi_attempts: 3,
        capi_permanent_error: true,
        capi_last_error: 'provider_unavailable: down',
        capi_locked_until: null,
      }),
    ])
    const res = await review(R1, { action: 'retry_capi' })
    expect(res.status).toBe(200)
    const row = fakeDb.rows('payment_receipts')[0]
    expect(row.capi_event_id).toBe('stable-event-id')
    expect(row.capi_attempts).toBe(0)
    expect(row.capi_permanent_error).toBe(false)
    expect(row.capi_last_error).toBeNull()
    expect(row.capi_next_attempt_at).toBeTruthy()
    expect(h.afterCallbacks).toHaveLength(1)
    await h.afterCallbacks[0]()
    expect(h.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ receiptId: R1, accountId: 'acc-1' }),
    )
  })

  it('refuses retry when not approved, already sent, missing event id or currently locked', async () => {
    fakeDb.seed('payment_receipts', [
      receiptRow({ status: 'pending_review' }),
      receiptRow({
        id: R2,
        status: 'approved',
        capi_event_id: 'e-sent',
        capi_sent: true,
        image_sha256: 'b'.repeat(64),
      }),
      receiptRow({
        id: R3,
        status: 'approved',
        capi_event_id: null,
        image_sha256: 'c'.repeat(64),
      }),
      receiptRow({
        id: R4,
        status: 'approved',
        capi_event_id: 'e-locked',
        capi_locked_until: new Date(Date.now() + 60_000).toISOString(),
        image_sha256: 'd'.repeat(64),
      }),
    ])
    expect((await review(R1, { action: 'retry_capi' })).status).toBe(409)
    expect((await review(R2, { action: 'retry_capi' })).status).toBe(409)
    expect((await review(R3, { action: 'retry_capi' })).status).toBe(409)
    expect((await review(R4, { action: 'retry_capi' })).status).toBe(409)
    expect(h.afterCallbacks).toHaveLength(0)
  })
})
