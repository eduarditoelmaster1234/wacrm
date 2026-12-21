import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => Promise<void> | void>,
  intake: vi.fn(),
  processJob: vi.fn(),
  messageUpsertResult: [{ id: 'msg-1' }] as Array<{ id: string }>,
  intakeCalls: [] as Record<string, unknown>[],
}))

vi.mock('next/server', () => ({
  after: (cb: () => Promise<void> | void) => {
    h.afterCallbacks.push(cb)
  },
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      switch (table) {
        case 'whatsapp_config':
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: null,
                    error: null,
                  }),
                }),
                maybeSingle: async () => ({
                  data: null,
                  error: null,
                }),
                then: (resolve: (r: unknown) => unknown) =>
                  resolve({
                    data: [
                      {
                        id: 'cfg-1',
                        account_id: 'acc-1',
                        user_id: 'user-1',
                        access_token: 'enc',
                        waba_id: 'waba-123',
                        phone_number_id: 'pn-1',
                        registered_at: '2026-01-01T00:00:00.000Z',
                        mirror_inbound_media: false,
                      },
                    ],
                    error: null,
                  }),
              }),
            }),
            update: () => ({
              eq: () => ({
                is: () => ({
                  then: (resolve: (r: unknown) => unknown) =>
                    resolve({ error: null }),
                }),
                then: (resolve: (r: unknown) => unknown) =>
                  resolve({ error: null }),
              }),
            }),
          }
        case 'contacts':
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
                is: () => ({
                  select: async () => ({ data: [{ id: 'contact-1' }], error: null }),
                }),
              }),
            }),
            insert: (row: Record<string, unknown>) => ({
              select: () => ({
                single: async () => ({
                  data: { id: 'contact-new', ...row },
                  error: null,
                }),
              }),
            }),
          }
        case 'conversations':
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [
                        {
                          id: 'conv-1',
                          account_id: 'acc-1',
                          contact_id: 'contact-1',
                        },
                      ],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }
        case 'messages':
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
            upsert: () => ({
              select: async () => ({
                data: h.messageUpsertResult,
                error: null,
              }),
            }),
          }
        default:
          throw new Error(`unexpected table: ${table}`)
      }
    },
    rpc: async () => ({ data: null, error: null }),
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: () => 'plain-token',
  encrypt: (v: string) => v,
  isLegacyFormat: () => false,
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  getMediaUrl: async () => ({
    url: 'https://lookaside.fbsbx.com/media',
    mimeType: 'image/jpeg',
    fileSize: 1024,
  }),
  downloadMedia: async () => ({ buffer: Buffer.alloc(0), contentType: 'image/jpeg' }),
}))
vi.mock('@/lib/whatsapp/mirror-inbound-media', () => ({
  mirrorInboundMedia: async () => null,
}))
vi.mock('@/lib/contacts/dedupe', () => ({
  findExistingContact: async () => ({
    id: 'contact-1',
    name: 'Ada',
    phone: '15551230000',
    referral_source: null,
  }),
  isUniqueViolation: () => false,
}))
vi.mock('@/lib/whatsapp/webhook-signature', () => ({
  verifyMetaWebhookSignature: () => ({ secret: 'app-secret', hasOtherApps: false }),
}))
vi.mock('@/lib/whatsapp/app-binding', () => ({
  isSignedByAccountApp: async () => true,
}))
vi.mock('@/lib/whatsapp/registration-from-inbound', () => ({
  markRegisteredFromInbound: async () => {},
}))
vi.mock('@/lib/whatsapp/template-webhook', () => ({
  isTemplateWebhookField: (field: string) => field.startsWith('message_template_'),
  handleTemplateWebhookChange: async () => {},
}))
vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: async () => {},
  resumeAwaitingReply: async () => false,
}))
vi.mock('@/lib/flows/engine', () => ({
  dispatchInboundToFlows: async () => ({ consumed: false }),
}))
vi.mock('@/lib/ai/auto-reply', () => ({
  dispatchInboundToAiReply: async () => {},
}))
vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: async () => {},
}))
vi.mock('@/lib/whatsapp/message-status-sync', () => ({
  applyMessageStatus: async () => [],
}))
vi.mock('@/lib/whatsapp/broadcast-recipient-webhook', () => ({
  applyBroadcastRecipientStatus: async () => {},
  flagBroadcastReply: async () => {},
}))
vi.mock('@/lib/conversations/reopen', () => ({
  reopenClosedConversation: async () => {},
}))
vi.mock('@/lib/conversations/first-inbound', () => ({
  claimFirstInboundMessage: async () => true,
}))
vi.mock('@/lib/payments/receipt-intake', () => ({
  maybeEnqueueReceiptFromWebhook: (args: Record<string, unknown>) => {
    h.intakeCalls.push(args)
    return h.intake(args)
  },
}))
vi.mock('@/lib/payments/receipt-processor', () => ({
  processReceiptJob: (jobId: string) => h.processJob(jobId),
}))

import { POST } from './route'

const CONTACTS = [{ wa_id: '15551230000', profile: { name: 'Ada' } }]

const IMAGE_MESSAGE = {
  id: 'wamid.IMG1',
  from: '15551230000',
  timestamp: '1700000000',
  type: 'image',
  image: { id: 'media-1', mime_type: 'image/jpeg', caption: 'comprobante' },
}

const PDF_MESSAGE = {
  id: 'wamid.PDF1',
  from: '15551230000',
  timestamp: '1700000000',
  type: 'document',
  document: {
    id: 'media-pdf-1',
    mime_type: 'application/pdf',
    filename: 'comprobante.pdf',
  },
}

const DOCX_MESSAGE = {
  id: 'wamid.DOCX1',
  from: '15551230000',
  timestamp: '1700000000',
  type: 'document',
  document: {
    id: 'media-docx-1',
    mime_type: 'application/msword',
    filename: 'contrato.doc',
  },
}

const TEXT_MESSAGE = {
  id: 'wamid.TEXT1',
  from: '15551230000',
  timestamp: '1700000000',
  type: 'text',
  text: { body: 'hola' },
}

function inboundRequest(message: Record<string, unknown>) {
  return new Request('http://localhost/api/whatsapp/webhook', {
    method: 'POST',
    headers: { 'x-hub-signature-256': 'sha256=stub' },
    body: JSON.stringify({
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'pn-1' },
                contacts: CONTACTS,
                messages: [message],
              },
            },
          ],
        },
      ],
    }),
  })
}

async function drainAfter() {
  for (const cb of h.afterCallbacks) await cb()
}

beforeEach(() => {
  vi.clearAllMocks()
  h.afterCallbacks = []
  h.intakeCalls = []
  h.messageUpsertResult = [{ id: 'msg-1' }]
  h.intake = vi.fn(async () => ({
    jobId: 'job-1',
    created: true,
    shouldProcess: true,
    reason: null,
  }))
  h.processJob = vi.fn(async () => ({ processed: true }))
})

describe('WhatsApp webhook — receipt intake integration', () => {
  it('acknowledges Meta immediately and processes the receipt inside after()', async () => {
    const res = (await POST(inboundRequest(IMAGE_MESSAGE))) as unknown as {
      status: number
      body: Record<string, unknown>
    }
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'received' })
    // Response returned before the after() callback ran.
    expect(h.afterCallbacks).toHaveLength(1)
    expect(h.intake).not.toHaveBeenCalled()

    await drainAfter()
    expect(h.intake).toHaveBeenCalledTimes(1)
    expect(h.intakeCalls[0]).toMatchObject({
      accountId: 'acc-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      messageDbId: 'msg-1',
      whatsappMessageId: 'wamid.IMG1',
      messageType: 'image',
      mediaId: 'media-1',
      mediaType: 'image/jpeg',
      wabaId: 'waba-123',
    })
    expect(h.processJob).toHaveBeenCalledWith('job-1')
  })

  it('forwards a compatible PDF document to intake', async () => {
    await POST(inboundRequest(PDF_MESSAGE))
    await drainAfter()
    expect(h.intakeCalls[0]).toMatchObject({
      messageType: 'document',
      mediaId: 'media-pdf-1',
      mediaType: 'application/pdf',
      fileName: 'comprobante.pdf',
      wabaId: 'waba-123',
    })
  })

  it('still routes a non-compatible document to intake, which rejects it', async () => {
    h.intake = vi.fn(async () => ({
      jobId: null,
      created: false,
      shouldProcess: false,
      reason: 'unsupported_media',
    }))
    await POST(inboundRequest(DOCX_MESSAGE))
    await drainAfter()
    expect(h.intakeCalls[0]).toMatchObject({
      messageType: 'document',
      mediaType: 'application/msword',
      fileName: 'contrato.doc',
    })
    expect(h.processJob).not.toHaveBeenCalled()
  })

  it('does not invoke receipt intake for plain text messages', async () => {
    await POST(inboundRequest(TEXT_MESSAGE))
    await drainAfter()
    expect(h.intake).not.toHaveBeenCalled()
    expect(h.processJob).not.toHaveBeenCalled()
  })

  it('does not enqueue when the feature is disabled (intake returns no job)', async () => {
    h.intake = vi.fn(async () => ({
      jobId: null,
      created: false,
      shouldProcess: false,
      reason: 'disabled',
    }))
    await POST(inboundRequest(IMAGE_MESSAGE))
    await drainAfter()
    expect(h.intake).toHaveBeenCalledTimes(1)
    expect(h.processJob).not.toHaveBeenCalled()
  })

  it('does not reprocess a redelivered message (idempotent message upsert)', async () => {
    h.messageUpsertResult = []
    const res = (await POST(inboundRequest(IMAGE_MESSAGE))) as unknown as {
      status: number
    }
    expect(res.status).toBe(200)
    await drainAfter()
    expect(h.intake).not.toHaveBeenCalled()
    expect(h.processJob).not.toHaveBeenCalled()
  })

  it('isolates processing errors so the webhook callback still completes', async () => {
    h.processJob = vi.fn(async () => {
      throw new Error('provider down')
    })
    const res = (await POST(inboundRequest(IMAGE_MESSAGE))) as unknown as {
      status: number
    }
    expect(res.status).toBe(200)
    await expect(drainAfter()).resolves.toBeUndefined()
    expect(h.processJob).toHaveBeenCalledTimes(1)
  })
})
