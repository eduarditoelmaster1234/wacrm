import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { resolveAccountLine } from '@/lib/whatsapp/line-credentials'
import {
  MetaCapiError,
  cleanCtwaClid,
  sendPurchaseEvent,
  verifyCapiConnection,
} from '@/lib/payments/meta-capi'
import type { MetaCapiConfigRow } from '@/lib/payments/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  isEncryptionConfigError,
  paymentsEncryptionErrorResponse,
  paymentsRouteErrorResponse,
} from '../../_shared/route-errors'

const bodySchema = z
  .object({
    contact_id: z.string().uuid().optional(),
    send_test_event: z.boolean().optional(),
  })
  .strict()

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function metaCapiHttpStatus(err: MetaCapiError): number {
  if (
    err.code === 'provider_unavailable' ||
    err.code === 'timeout' ||
    err.code === 'network_error' ||
    err.code === 'rate_limited' ||
    err.code === 'meta_rejected' ||
    err.code === 'provider_error'
  ) {
    return 502
  }
  return 400
}

function metaErrorBody(err: MetaCapiError) {
  return {
    error: err.message,
    code: err.code,
    retryable: err.retryable,
    meta: {
      http_status: err.httpStatus,
      code: err.metaCode,
      subcode: err.metaSubcode,
      fbtrace_id: err.fbtraceId,
    },
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const limit = checkRateLimit(`payments-capi-test:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const rawBody = await request.json().catch(() => ({}))
    const parsed = bodySchema.safeParse(rawBody ?? {})
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Cuerpo de solicitud inválido.' },
        { status: 400 },
      )
    }
    const body = parsed.data

    const db = supabaseAdmin()
    const { data: configData, error: configErr } = await db
      .from('meta_capi_configs')
      .select('*')
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (configErr) {
      return paymentsRouteErrorResponse({
        route: 'capi-config/test',
        action: 'load config',
        fallbackMessage: 'No se pudo cargar la configuración.',
        fallbackCode: 'payments_config_load_failed',
        error: configErr,
      })
    }
    const config = configData as MetaCapiConfigRow | null
    if (!config?.dataset_id) {
      return NextResponse.json(
        { error: 'Falta configurar el Dataset ID de Meta.', code: 'missing_dataset_id' },
        { status: 400 },
      )
    }
    if (!config.access_token_encrypted) {
      return NextResponse.json(
        { error: 'Falta configurar el token de acceso de Meta.', code: 'missing_access_token' },
        { status: 400 },
      )
    }

    let accessToken: string
    try {
      accessToken = decrypt(config.access_token_encrypted)
    } catch (err) {
      if (isEncryptionConfigError(err)) {
        return paymentsEncryptionErrorResponse(
          'capi-config/test',
          'decrypt access token',
          err,
        )
      }
      return NextResponse.json(
        {
          error: 'El token guardado no se pudo descifrar. Volvé a cargarlo.',
          code: 'token_decryption_failed',
        },
        { status: 400 },
      )
    }

    interface WaConfigLite {
      waba_id?: string | null
      phone_number_id?: string | null
    }
    let waConfig: WaConfigLite | null = null
    try {
      waConfig = (await resolveAccountLine<WaConfigLite & { id: string }>(
        db,
        ctx.accountId,
        null,
        'id, waba_id, phone_number_id, status, is_archived, created_at',
      )) as unknown as WaConfigLite | null
    } catch {
      waConfig = null
    }
    const wabaId = typeof waConfig?.waba_id === 'string' ? waConfig.waba_id : null

    let verification
    try {
      verification = await verifyCapiConnection({
        datasetId: config.dataset_id,
        accessToken,
        wabaId,
      })
    } catch (err) {
      if (err instanceof MetaCapiError) {
        return NextResponse.json(metaErrorBody(err), {
          status: metaCapiHttpStatus(err),
        })
      }
      console.error(
        '[payments/capi-config/test] verification failed:',
        err instanceof Error ? err.message : err,
      )
      return NextResponse.json(
        { error: 'No se pudo verificar la conexión con Meta.' },
        { status: 502 },
      )
    }

    let testEvent: Record<string, unknown> | null = null
    if (config.test_event_code && body.send_test_event !== false) {
      interface ContactLite {
        phone?: string | null
        referral_source?: unknown
      }
      let contact: ContactLite | null = null
      try {
        if (body.contact_id && UUID_RE.test(body.contact_id)) {
          const { data } = await db
            .from('contacts')
            .select('phone, referral_source')
            .eq('id', body.contact_id)
            .eq('account_id', ctx.accountId)
            .maybeSingle()
          contact = (data as unknown as ContactLite | null) ?? null
        } else {
          const { data } = await db
            .from('contacts')
            .select('phone, referral_source')
            .eq('account_id', ctx.accountId)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          contact = (data as unknown as ContactLite | null) ?? null
        }
      } catch {
        contact = null
      }

      const rawReferral =
        contact?.referral_source &&
        typeof contact.referral_source === 'object' &&
        !Array.isArray(contact.referral_source)
          ? (contact.referral_source as { ctwa_clid?: unknown }).ctwa_clid
          : null
      const ctwaClid = typeof rawReferral === 'string' ? cleanCtwaClid(rawReferral) : null

      try {
        const result = await sendPurchaseEvent({
          datasetId: config.dataset_id,
          accessToken,
          testEventCode: config.test_event_code,
          eventId: `wacrm:test:${crypto.randomUUID()}`,
          eventTime: new Date(),
          value: 0.01,
          currency: config.default_currency || 'ARS',
          wabaId,
          ctwaClid,
          phone: typeof contact?.phone === 'string' ? contact.phone : null,
          phoneNumberId:
            typeof waConfig?.phone_number_id === 'string'
              ? waConfig.phone_number_id
              : null,
        })
        testEvent = {
          sent: true,
          test_event_code: config.test_event_code,
          events_received: result.eventsReceived,
          fbtrace_id: result.fbtraceId,
        }
      } catch (err) {
        if (err instanceof MetaCapiError) {
          return NextResponse.json(
            {
              ...metaErrorBody(err),
              dataset: verification.dataset,
              test_event: { sent: false, code: err.code },
            },
            { status: metaCapiHttpStatus(err) },
          )
        }
        console.error(
          '[payments/capi-config/test] test event failed:',
          err instanceof Error ? err.message : err,
        )
        return NextResponse.json(
          {
            error: 'No se pudo enviar el evento de prueba a Meta.',
            code: 'test_event_failed',
          },
          { status: 502 },
        )
      }
    }

    return NextResponse.json({
      ok: true,
      dataset: verification.dataset,
      waba_checked: verification.wabaChecked,
      waba_dataset_id: verification.wabaDatasetId,
      test_event: testEvent,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
