import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb, makeReceiptConfig } from '@/lib/payments/__test-helpers__/fake-db'
import { encrypt } from '@/lib/whatsapp/encryption'

const h = vi.hoisted(() => ({
  role: 'admin' as string | null,
  userId: 'user-1',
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

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const fakeDb = new FakeDb()
h.db = fakeDb
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TestBody = Record<string, any>

const TOKEN = 'meta-secret-token'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function post(body: Record<string, unknown> = {}) {
  return (await POST(
    new Request('http://localhost/api/payments/capi-config/test', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )) as unknown as { status: number; body: TestBody }
}

function seedConfig(overrides: Record<string, unknown> = {}) {
  fakeDb.seed('meta_capi_configs', [
    makeReceiptConfig({
      enabled: true,
      dataset_id: '1234567890',
      access_token_encrypted: encrypt(TOKEN),
      ...overrides,
    }),
  ])
  fakeDb.seed('whatsapp_config', [
    {
      id: 'wa-1',
      account_id: 'acc-1',
      waba_id: '999888777',
      phone_number_id: 'pn-1',
    },
  ])
  fakeDb.seed('contacts', [
    {
      id: 'c-1',
      account_id: 'acc-1',
      phone: '+54 9 11 5555-2222',
      referral_source: { ctwa_clid: 'ctwa-1' },
      updated_at: new Date().toISOString(),
    },
  ])
}

beforeEach(() => {
  __resetRateLimitForTests()
  fakeDb.reset()
  h.role = 'admin'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('POST /api/payments/capi-config/test', () => {
  it('enforces admin/owner permissions and auth', async () => {
    seedConfig()
    h.role = null
    expect((await post()).status).toBe(401)
    h.role = 'viewer'
    expect((await post()).status).toBe(403)
    h.role = 'agent'
    expect((await post()).status).toBe(403)
  })

  it('returns clear errors when credentials are missing or undecryptable', async () => {
    expect((await post()).status).toBe(400)
    seedConfig({ dataset_id: null, enabled: false })
    expect((await post()).body.code).toBe('missing_dataset_id')
    fakeDb.reset()
    seedConfig({ access_token_encrypted: 'corrupted-ciphertext' })
    const res = await post()
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('token_decryption_failed')
  })

  it('verifies dataset connection with a real Graph call and never returns the token', async () => {
    seedConfig()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: '1234567890', name: 'Receipts DS' }))
      .mockResolvedValueOnce(jsonResponse({ id: '1234567890' }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await post()
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      ok: true,
      dataset: { id: '1234567890', name: 'Receipts DS' },
      waba_checked: true,
      waba_dataset_id: '1234567890',
      test_event: null,
    })
    expect(JSON.stringify(res.body)).not.toContain(TOKEN)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://graph.facebook.com/v21.0/1234567890?fields=id,name')
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    )
  })

  it('reports Meta verification errors (invalid token / dataset mismatch)', async () => {
    seedConfig()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { error: { message: 'Invalid OAuth token', code: 190, type: 'OAuthException' } },
          401,
        ),
      ),
    )
    const invalid = await post()
    expect(invalid.status).toBe(400)
    expect(invalid.body.code).toBe('invalid_token')
    expect(JSON.stringify(invalid.body)).not.toContain(TOKEN)

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ id: '1234567890', name: 'DS' }))
        .mockResolvedValueOnce(jsonResponse({ id: 'different-dataset' })),
    )
    const mismatch = await post()
    expect(mismatch.status).toBe(400)
    expect(mismatch.body.code).toBe('dataset_waba_mismatch')
  })

  it('sends and verifies a test event when test_event_code is configured', async () => {
    seedConfig({ test_event_code: 'TEST12345' })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: '1234567890', name: 'DS' }))
      .mockResolvedValueOnce(jsonResponse({ id: '1234567890' }))
      .mockResolvedValueOnce(
        jsonResponse({ events_received: 1, fbtrace_id: 'trace-test' }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const res = await post()
    expect(res.status).toBe(200)
    expect(res.body.test_event).toEqual({
      sent: true,
      test_event_code: 'TEST12345',
      events_received: 1,
      fbtrace_id: 'trace-test',
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const [url, init] = fetchMock.mock.calls[2] as unknown as [string, RequestInit]
    expect(url).toContain('/1234567890/events')
    const body = JSON.parse(String(init.body))
    expect(body.test_event_code).toBe('TEST12345')
    expect(body.data[0]).toMatchObject({
      event_name: 'Purchase',
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: {
        whatsapp_business_account_id: '999888777',
        ctwa_clid: 'ctwa-1',
      },
      custom_data: { currency: 'ARS' },
    })
    expect(JSON.stringify(res.body)).not.toContain(TOKEN)
  })

  it('fails when Meta does not confirm the test event', async () => {
    seedConfig({ test_event_code: 'TEST12345' })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ id: '1234567890', name: 'DS' }))
        .mockResolvedValueOnce(jsonResponse({ id: '1234567890' }))
        .mockResolvedValueOnce(jsonResponse({ events_received: 0 })),
    )
    const res = await post()
    expect(res.status).toBe(502)
    expect(res.body.code).toBe('meta_rejected')
    expect(res.body.test_event).toMatchObject({ sent: false })
  })
})
