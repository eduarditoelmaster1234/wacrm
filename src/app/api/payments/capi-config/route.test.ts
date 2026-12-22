import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb, makeReceiptConfig } from '@/lib/payments/__test-helpers__/fake-db'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'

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

import { GET, PUT } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const fakeDb = new FakeDb()
h.db = fakeDb

function put(body: Record<string, unknown>) {
  return PUT(
    new Request('http://localhost/api/payments/capi-config', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  fakeDb.reset()
  h.role = 'admin'
  h.accountId = 'acc-1'
  h.userId = 'user-1'
})

describe('GET /api/payments/capi-config', () => {
  it('returns 401 without a session and 403 for viewer/agent', async () => {
    h.role = null
    expect((await (GET() as unknown as Promise<{ status: number }>)).status).toBe(401)
    h.role = 'viewer'
    expect((await (GET() as unknown as Promise<{ status: number }>)).status).toBe(403)
    h.role = 'agent'
    expect((await (GET() as unknown as Promise<{ status: number }>)).status).toBe(403)
  })

  it('returns defaults when no config exists', async () => {
    const res = (await GET()) as unknown as {
      status: number
      body: Record<string, unknown>
    }
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      configured: false,
      enabled: false,
      default_currency: 'ARS',
      approval_mode: 'manual',
      monthly_receipt_limit: 5000,
      ai_provider: null,
      hasAccessToken: false,
      hasAiApiKey: false,
    })
  })

  it('serializes legacy provider configs as unconfigured without leaking or reusing keys', async () => {
    for (const legacyProvider of ['platform_default', 'gemini', 'openai']) {
      fakeDb.reset()
      fakeDb.seed('meta_capi_configs', [
        makeReceiptConfig({
          ai_provider: legacyProvider,
          ai_api_key_encrypted: encrypt(`${legacyProvider}-legacy-key`),
          monthly_receipt_limit: 50,
        }),
      ])
      const res = (await GET()) as unknown as {
        status: number
        body: Record<string, unknown>
      }
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        configured: true,
        ai_provider: null,
        ai_model: null,
        hasAiApiKey: false,
        monthly_receipt_limit: 50,
      })
      expect(JSON.stringify(res.body)).not.toContain(`${legacyProvider}-legacy-key`)
    }
  })

  it('returns a safe diagnostic code when the payments schema is missing', async () => {
    const original = h.db
    const error = {
      code: 'PGRST205',
      message: "Could not find the table 'public.meta_capi_configs' in the schema cache",
      details: null,
      hint: null,
    }
    h.db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error }),
          }),
        }),
      }),
    } as unknown as FakeDb
    const logSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = (await GET()) as unknown as {
        status: number
        body: Record<string, unknown>
      }
      expect(res.status).toBe(500)
      expect(res.body).toMatchObject({ code: 'payments_schema_missing' })
      expect(JSON.stringify(res.body)).not.toContain('public.meta_capi_configs')
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('[payments/capi-config] GET load failed'),
        expect.objectContaining({ code: 'PGRST205' }),
      )
    } finally {
      logSpy.mockRestore()
      h.db = original
    }
  })

  it('returns the centralized recommended model for legacy stored model values', async () => {
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        ai_provider: 'anthropic',
        ai_model: 'claude-legacy-custom',
        ai_api_key_encrypted: encrypt('existing-ai'),
      }),
    ])
    const res = (await GET()) as unknown as {
      status: number
      body: Record<string, unknown>
    }
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      ai_provider: 'anthropic',
      ai_model: 'claude-haiku-5-5',
      hasAiApiKey: true,
    })
  })

  it('never leaks encrypted or plaintext tokens or AI keys', async () => {
    const encToken = encrypt('meta-token-plain')
    const encAi = encrypt('ai-key-plain')
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        access_token_encrypted: encToken,
        ai_api_key_encrypted: encAi,
        enabled: true,
        dataset_id: '1234567890',
      }),
    ])
    const res = (await GET()) as unknown as {
      status: number
      body: Record<string, unknown>
    }
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      configured: true,
      enabled: true,
      hasAccessToken: true,
      hasAiApiKey: true,
    })
    const serialized = JSON.stringify(res.body)
    expect(serialized).not.toContain(encToken)
    expect(serialized).not.toContain('meta-token-plain')
    expect(serialized).not.toContain(encAi)
    expect(serialized).not.toContain('ai-key-plain')
    expect(res.body).not.toHaveProperty('access_token_encrypted')
    expect(res.body).not.toHaveProperty('ai_api_key_encrypted')
  })
})

describe('PUT /api/payments/capi-config', () => {
  it('denies viewer and agent', async () => {
    h.role = 'viewer'
    expect((await put({ enabled: false })).status).toBe(403)
    h.role = 'agent'
    expect((await put({ enabled: false })).status).toBe(403)
    expect(fakeDb.rows('meta_capi_configs')).toHaveLength(0)
  })

  it('requires admin/owner and rejects account_id tampering in the body', async () => {
    h.role = 'owner'
    const res = await put({ account_id: 'acc-2', enabled: false })
    expect(res.status).toBe(400)
    expect(fakeDb.rows('meta_capi_configs')).toHaveLength(0)
  })

  it('encrypts tokens at rest and never returns them', async () => {
    const res = await put({
      enabled: true,
      dataset_id: '1234567890',
      access_token: 'meta-token-plain',
      ai_api_key: 'ai-key-plain',
      allowed_aliases: ['casino.demo', 'casino.demo'],
    })
    expect(res.status).toBe(200)
    const row = fakeDb.rows('meta_capi_configs')[0]
    expect(row.access_token_encrypted).not.toBe('meta-token-plain')
    expect(decrypt(row.access_token_encrypted)).toBe('meta-token-plain')
    expect(row.ai_api_key_encrypted).not.toBe('ai-key-plain')
    expect(decrypt(row.ai_api_key_encrypted)).toBe('ai-key-plain')
    expect(row.allowed_aliases).toEqual(['casino.demo'])
    expect(row.account_id).toBe('acc-1')
    const serialized = JSON.stringify(res.body)
    expect(serialized).not.toContain('meta-token-plain')
    expect(serialized).not.toContain('ai-key-plain')
    expect(serialized).not.toContain(row.access_token_encrypted)
    expect(row.ai_provider).toBe('anthropic')
    expect(row.ai_model).toBe('claude-haiku-5-5')
    expect(res.body).toMatchObject({
      hasAccessToken: true,
      hasAiApiKey: true,
      ai_provider: 'anthropic',
      ai_model: 'claude-haiku-5-5',
      enabled: true,
    })
  })

  it('preserves existing secrets on partial updates and updates only sent fields', async () => {
    const encToken = encrypt('existing-token')
    const encAi = encrypt('existing-ai')
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        enabled: true,
        dataset_id: '1234567890',
        access_token_encrypted: encToken,
        ai_api_key_encrypted: encAi,
        allowed_aliases: ['casino.demo'],
        approval_mode: 'manual',
      }),
    ])
    const res = await put({
      approval_mode: 'auto',
      allowed_aliases: ['nuevo.alias'],
      max_receipt_age_hours: 48,
    })
    expect(res.status).toBe(200)
    const row = fakeDb.rows('meta_capi_configs')[0]
    expect(row.access_token_encrypted).toBe(encToken)
    expect(row.ai_api_key_encrypted).toBe(encAi)
    expect(row.approval_mode).toBe('auto')
    expect(row.allowed_aliases).toEqual(['nuevo.alias'])
    expect(row.max_receipt_age_hours).toBe(48)
    expect(row.dataset_id).toBe('1234567890')
  })

  it('clears a secret only with an explicit instruction', async () => {
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        enabled: true,
        dataset_id: '1234567890',
        access_token_encrypted: encrypt('existing-token'),
        ai_api_key_encrypted: encrypt('existing-ai'),
      }),
    ])
    const res = await put({
      enabled: false,
      clear_access_token: true,
      clear_ai_api_key: true,
    })
    expect(res.status).toBe(200)
    const row = fakeDb.rows('meta_capi_configs')[0]
    expect(row.access_token_encrypted).toBeNull()
    expect(row.ai_api_key_encrypted).toBeNull()
    expect(res.body).toMatchObject({
      hasAccessToken: false,
      hasAiApiKey: false,
    })
  })

  it('rejects contradictory set+clear instructions and invalid values', async () => {
    expect(
      (await put({ access_token: 'x', clear_access_token: true })).status,
    ).toBe(400)
    expect(
      (await put({ ai_api_key: 'x', clear_ai_api_key: true })).status,
    ).toBe(400)
    expect((await put({ max_receipt_age_hours: 9999 })).status).toBe(400)
    expect((await put({ min_confidence_score: 2 })).status).toBe(400)
    expect((await put({ default_currency: 'ZZZ' })).status).toBe(400)
    for (const removed of ['platform_default', 'gemini', 'openai']) {
      expect(
        (await put({ ai_provider: removed, ai_api_key: 'x' })).status,
      ).toBe(400)
    }
    expect(
      (
        await put({
          ai_provider: 'anthropic',
          ai_api_key: 'x',
          ai_model: 'client-chosen-model',
        })
      ).status,
    ).toBe(400)
  })

  it('stores Anthropic keys with the fixed backend model and never reuses legacy keys', async () => {
    const res = await put({
      ai_api_key: 'anthropic-key',
    })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      ai_provider: 'anthropic',
      ai_model: 'claude-haiku-5-5',
      hasAiApiKey: true,
      monthly_receipt_limit: 5000,
    })

    fakeDb.reset()
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        ai_provider: 'gemini',
        ai_model: 'gemini-helium',
        ai_api_key_encrypted: encrypt('old-gemini-key'),
        dataset_id: '1234567890',
        access_token_encrypted: encrypt('meta-token'),
        enabled: false,
      }),
    ])
    const missingKey = await put({ ai_provider: 'anthropic' })
    expect(missingKey.status).toBe(400)
    expect(missingKey.body).toMatchObject({ code: 'ai_api_key_required' })

    const replaced = await put({ ai_api_key: 'new-anthropic-key' })
    expect(replaced.status).toBe(200)
    const row = fakeDb.rows('meta_capi_configs')[0]
    expect(row.ai_provider).toBe('anthropic')
    expect(row.ai_model).toBe('claude-haiku-5-5')
    expect(decrypt(row.ai_api_key_encrypted)).toBe('new-anthropic-key')
    expect(replaced.body).toMatchObject({
      ai_provider: 'anthropic',
      ai_model: 'claude-haiku-5-5',
      hasAiApiKey: true,
    })
  })

  it('creates new accounts with the 5,000 monthly limit', async () => {
    const res = await put({ enabled: false })
    expect(res.status).toBe(200)
    expect(fakeDb.rows('meta_capi_configs')[0].monthly_receipt_limit).toBe(5000)
    expect(res.body).toMatchObject({ monthly_receipt_limit: 5000 })
  })

  it('refuses to enable without dataset and token', async () => {
    const res = await put({ enabled: true, dataset_id: '1234567890' })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'capi_credentials_required' })
    expect(fakeDb.rows('meta_capi_configs')).toHaveLength(0)
  })

  it('pauses an active integration when credentials are explicitly removed', async () => {
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        enabled: true,
        dataset_id: '1234567890',
        access_token_encrypted: encrypt('existing-token'),
      }),
    ])
    const res = await put({ clear_access_token: true })
    expect(res.status).toBe(200)
    const row = fakeDb.rows('meta_capi_configs')[0]
    expect(row.access_token_encrypted).toBeNull()
    expect(row.enabled).toBe(false)
    expect(res.body).toMatchObject({
      enabled: false,
      hasAccessToken: false,
    })
  })

  it('rejects enabling the reader without AI provider credentials and pauses on key removal', async () => {
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        enabled: false,
        dataset_id: '1234567890',
        access_token_encrypted: encrypt('existing-token'),
        ai_provider: null,
        ai_api_key_encrypted: null,
      }),
    ])
    const denied = await put({ enabled: true })
    expect(denied.status).toBe(400)
    expect(denied.body).toMatchObject({ code: 'ai_credentials_required' })

    fakeDb.reset()
    fakeDb.seed('meta_capi_configs', [
      makeReceiptConfig({
        enabled: true,
        dataset_id: '1234567890',
        access_token_encrypted: encrypt('existing-token'),
        ai_provider: 'anthropic',
        ai_api_key_encrypted: encrypt('existing-ai'),
      }),
    ])
    const cleared = await put({ clear_ai_api_key: true })
    expect(cleared.status).toBe(200)
    const row = fakeDb.rows('meta_capi_configs')[0]
    expect(row.ai_api_key_encrypted).toBeNull()
    expect(row.ai_provider).toBeNull()
    expect(row.ai_model).toBeNull()
    expect(row.enabled).toBe(false)
  })
})
