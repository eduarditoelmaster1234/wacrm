import crypto from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  MetaCapiError,
  buildCapiPurchasePayload,
  buildCapiUserData,
  cleanCtwaClid,
  hashCapiPhone,
  metaCapiBase,
  normalizeCapiPhone,
  sanitizeCapiResponse,
  sendPurchaseEvent,
  verifyCapiConnection,
} from './meta-capi'

const EVENT_TIME = new Date('2026-12-21T12:00:00.000Z')

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function baseSendArgs(fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}) {
  return {
    datasetId: '1234567890',
    accessToken: 'meta-secret-token',
    eventId: 'wacrm:receipt:r-1',
    eventTime: EVENT_TIME,
    value: 1500.5,
    currency: 'ARS',
    wabaId: '999888777',
    ctwaClid: 'ARAkLkA8rmlFeiCktEJQ-unhashed',
    fetchImpl,
    ...overrides,
  }
}

describe('version and identity helpers', () => {
  it('reuses meta-version helpers and rejects versions before v21', () => {
    expect(metaCapiBase('v27.0')).toBe('https://graph.facebook.com/v27.0')
    expect(() => metaCapiBase('v20.0')).toThrowError(MetaCapiError)
  })

  it('keeps ctwa_clid unhashed and never hashes it', () => {
    const id = 'ARAkLkA8rmlFeiCktEJQ-QTwRiyYHA'
    expect(cleanCtwaClid(` ${id} `)).toBe(id)
    const userData = buildCapiUserData({ wabaId: '999', ctwaClid: id })
    expect(userData).toEqual({
      whatsapp_business_account_id: '999',
      ctwa_clid: id,
    })
    expect(JSON.stringify(userData)).not.toContain(
      crypto.createHash('sha256').update(id).digest('hex'),
    )
  })

  it('normalizes phone digits per Meta rules and hashes for fallback matching', () => {
    expect(normalizeCapiPhone('+54 9 11 0000-1234')).toBe('5491100001234')
    expect(normalizeCapiPhone('0054 9 11 5555-2222')).toBe('5491155552222')
    expect(normalizeCapiPhone('abc')).toBeNull()

    const userData = buildCapiUserData({
      wabaId: '999',
      phone: '+54 9 11 0000-1234',
      phoneNumberId: 'pn-1',
    })
    const expected = crypto
      .createHash('sha256')
      .update('5491100001234')
      .digest('hex')
    expect(expected).toBe(hashCapiPhone('5491100001234'))
    expect(userData).toEqual({
      whatsapp_business_account_id: '999',
      ph: [expected],
      whatsapp_phone_number_id: 'pn-1',
    })
    expect(userData).not.toHaveProperty('ctwa_clid')
  })

  it('refuses to build an incomplete user_data payload', () => {
    expect(() => buildCapiUserData({ wabaId: '999' })).toThrowError(
      /ctwa_clid ni un teléfono/i,
    )
    expect(() => buildCapiUserData({ wabaId: null, ctwaClid: 'x' })).toThrowError(
      /WABA/i,
    )
  })
})

describe('buildCapiPurchasePayload', () => {
  it('builds the official Purchase payload with ctwa_clid and test_event_code', () => {
    const payload = buildCapiPurchasePayload({
      eventId: 'wacrm:receipt:r-1',
      eventTime: EVENT_TIME,
      value: 1500.5,
      currency: 'ars',
      wabaId: '999888777',
      ctwaClid: 'click-id',
      testEventCode: 'TEST12345',
    })
    expect(payload).toEqual({
      data: [
        {
          event_name: 'Purchase',
          event_time: Math.floor(EVENT_TIME.getTime() / 1000),
          event_id: 'wacrm:receipt:r-1',
          action_source: 'business_messaging',
          messaging_channel: 'whatsapp',
          user_data: {
            whatsapp_business_account_id: '999888777',
            ctwa_clid: 'click-id',
          },
          custom_data: { value: 1500.5, currency: 'ARS' },
        },
      ],
      test_event_code: 'TEST12345',
    })
  })

  it('omits test_event_code when not configured and validates currency/amount', () => {
    const payload = buildCapiPurchasePayload({
      eventId: 'e',
      eventTime: EVENT_TIME,
      value: 10,
      currency: 'USD',
      wabaId: 'w',
      phone: '15551234567',
    })
    expect(payload).not.toHaveProperty('test_event_code')
    expect(() =>
      buildCapiPurchasePayload({
        eventId: 'e',
        eventTime: EVENT_TIME,
        value: 10,
        currency: 'dollars',
        wabaId: 'w',
        phone: '15551234567',
      }),
    ).toThrowError(/ISO 4217/)
    expect(() =>
      buildCapiPurchasePayload({
        eventId: 'e',
        eventTime: EVENT_TIME,
        value: -1,
        currency: 'ARS',
        wabaId: 'w',
        phone: '15551234567',
      }),
    ).toThrowError(/importe/i)
  })
})

describe('sendPurchaseEvent', () => {
  it('posts to the dataset events endpoint with sanitized success handling', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ events_received: 1, fbtrace_id: 'trace-1' }),
    )
    const result = await sendPurchaseEvent(
      baseSendArgs(fetchMock as unknown as typeof fetch, {
        testEventCode: 'TEST1',
        apiVersion: 'v27.0',
      }),
    )
    expect(result).toMatchObject({
      eventsReceived: 1,
      fbtraceId: 'trace-1',
      httpStatus: 200,
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://graph.facebook.com/v27.0/1234567890/events')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer meta-secret-token',
    )
    const body = JSON.parse(String(init.body))
    expect(body.test_event_code).toBe('TEST1')
    expect(body.data[0]).toMatchObject({
      event_name: 'Purchase',
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      event_id: 'wacrm:receipt:r-1',
      user_data: {
        whatsapp_business_account_id: '999888777',
        ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ-unhashed',
      },
      custom_data: { value: 1500.5, currency: 'ARS' },
    })
  })

  it('does not mark success when Meta confirms zero events', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ events_received: 0 }))
    await expect(
      sendPurchaseEvent(baseSendArgs(fetchMock as unknown as typeof fetch)),
    ).rejects.toMatchObject({ code: 'meta_rejected', retryable: false })
  })

  it('maps invalid token and permission errors as permanent', async () => {
    const invalidToken = vi.fn(async () =>
      jsonResponse(
        { error: { message: 'Invalid OAuth access token meta-secret-token', code: 190, type: 'OAuthException', fbtrace_id: 't1' } },
        401,
      ),
    )
    await expect(
      sendPurchaseEvent(baseSendArgs(invalidToken as unknown as typeof fetch)),
    ).rejects.toMatchObject({
      code: 'invalid_token',
      retryable: false,
      metaCode: 190,
    })
    try {
      await sendPurchaseEvent(baseSendArgs(invalidToken as unknown as typeof fetch))
    } catch (err) {
      expect((err as Error).message).not.toContain('meta-secret-token')
    }

    const forbidden = vi.fn(async () =>
      jsonResponse(
        { error: { message: 'Permission denied', code: 200 } },
        403,
      ),
    )
    await expect(
      sendPurchaseEvent(baseSendArgs(forbidden as unknown as typeof fetch)),
    ).rejects.toMatchObject({ code: 'permission_denied', retryable: false })
  })

  it('maps timeout, network and 5xx errors as retryable', async () => {
    const timeout = vi.fn(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
    })
    await expect(
      sendPurchaseEvent(baseSendArgs(timeout as unknown as typeof fetch)),
    ).rejects.toMatchObject({ code: 'timeout', retryable: true })

    const network = vi.fn(async () => {
      throw new Error('socket hang up')
    })
    await expect(
      sendPurchaseEvent(baseSendArgs(network as unknown as typeof fetch)),
    ).rejects.toMatchObject({ code: 'network_error', retryable: true })

    const server = vi.fn(async () =>
      jsonResponse({ error: { message: 'temporarily unavailable' } }, 503),
    )
    await expect(
      sendPurchaseEvent(baseSendArgs(server as unknown as typeof fetch)),
    ).rejects.toMatchObject({ code: 'provider_unavailable', retryable: true })
  })

  it('uses hashed phone fallback when no ctwa_clid exists', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ events_received: 1, fbtrace_id: 't' }),
    )
    await sendPurchaseEvent(
      baseSendArgs(fetchMock as unknown as typeof fetch, {
        ctwaClid: null,
        phone: '+54 9 11 5555-2222',
      }),
    )
    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body.data[0].user_data.ctwa_clid).toBeUndefined()
    expect(body.data[0].user_data.ph).toEqual([
      crypto.createHash('sha256').update('5491155552222').digest('hex'),
    ])
  })
})

describe('verifyCapiConnection', () => {
  it('verifies the dataset and WABA dataset association with a real Graph call', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: '1234567890', name: 'Receipts Dataset' }))
      .mockResolvedValueOnce(jsonResponse({ id: '1234567890' }))
    const result = await verifyCapiConnection({
      datasetId: '1234567890',
      accessToken: 'token',
      wabaId: '999888777',
      apiVersion: 'v27.0',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result).toEqual({
      dataset: { id: '1234567890', name: 'Receipts Dataset' },
      wabaDatasetId: '1234567890',
      wabaChecked: true,
    })
    const firstUrl = fetchMock.mock.calls[0][0] as string
    expect(firstUrl).toBe(
      'https://graph.facebook.com/v27.0/1234567890?fields=id,name',
    )
    const secondUrl = fetchMock.mock.calls[1][0] as string
    expect(secondUrl).toBe('https://graph.facebook.com/v27.0/999888777/dataset')
  })

  it('rejects a dataset that does not belong to the WABA', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: '1234567890', name: 'DS' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'other-dataset' }))
    await expect(
      verifyCapiConnection({
        datasetId: '1234567890',
        accessToken: 'token',
        wabaId: '999888777',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'dataset_waba_mismatch', retryable: false })
  })

  it('surfaces invalid token errors', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: { message: 'Invalid token', code: 190, type: 'OAuthException' } }, 401),
    )
    await expect(
      verifyCapiConnection({
        datasetId: '1234567890',
        accessToken: 'token',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'invalid_token' })
  })
})

describe('sanitizeCapiResponse', () => {
  it('redacts tokens and sensitive keys recursively', () => {
    const sanitized = sanitizeCapiResponse(
      {
        access_token: 'should-hide',
        nested: { message: 'failed with secret-token-here', ok: true },
        events_received: 1,
      },
      'secret-token-here',
    )
    expect(sanitized).toEqual({
      access_token: '[redacted]',
      nested: { message: 'failed with [redacted]', ok: true },
      events_received: 1,
    })
  })
})
