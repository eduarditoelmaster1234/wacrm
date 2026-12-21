import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  processDueReceiptJobs: vi.fn(async () => ({
    claimed: 2,
    processed: 1,
    failed: 0,
    retried: 1,
    results: [],
  })),
  processDueCapiSends: vi.fn(async () => ({
    claimed: 3,
    sent: 2,
    failed: 1,
    results: [],
  })),
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/payments/receipt-processor', () => ({
  processDueReceiptJobs: (...args: unknown[]) =>
    h.processDueReceiptJobs(...(args as [])),
  processDueCapiSends: (...args: unknown[]) =>
    h.processDueCapiSends(...(args as [])),
}))

import { GET } from './route'

function call(secret?: string) {
  return GET(
    new Request('http://localhost/api/payments/cron', {
      headers: secret ? { 'x-cron-secret': secret } : {},
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('AUTOMATION_CRON_SECRET', 'cron-secret-value')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('GET /api/payments/cron', () => {
  it('returns 503 when the cron secret is not configured', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', '')
    expect((await call('anything')).status).toBe(503)
  })

  it('rejects missing or wrong cron secret with 401', async () => {
    expect((await call()).status).toBe(401)
    expect((await call('wrong')).status).toBe(401)
    expect(h.processDueReceiptJobs).not.toHaveBeenCalled()
  })

  it('drains receipt jobs and CAPI retries with the valid secret', async () => {
    const res = await call('cron-secret-value')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      jobs: { claimed: 2, processed: 1, failed: 0, retried: 1 },
      capi: { claimed: 3, sent: 2, failed: 1 },
    })
    expect(h.processDueReceiptJobs).toHaveBeenCalledTimes(1)
    expect(h.processDueCapiSends).toHaveBeenCalledTimes(1)
  })

  it('returns 500 when the recovery run fails', async () => {
    h.processDueReceiptJobs.mockRejectedValueOnce(new Error('db down'))
    const res = await call('cron-secret-value')
    expect(res.status).toBe(500)
  })
})
