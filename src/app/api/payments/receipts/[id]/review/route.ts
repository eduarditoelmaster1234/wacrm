import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { normalizeAmountValue } from '@/lib/payments/receipt-vision'
import { dispatchReceiptCapi } from '@/lib/payments/receipt-processor'
import { scheduleAfter } from '@/lib/payments/background'
import type { PaymentReceiptRow, ReceiptStatus } from '@/lib/payments/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { paymentsRouteErrorResponse } from '../../../_shared/route-errors'

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const reviewSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('approve'),
      amount: z
        .union([z.number(), z.string().trim().min(1).max(64)])
        .optional(),
      note: z.string().trim().max(500).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('reject'),
      reason: z.string().trim().max(500).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('retry_capi'),
    })
    .strict(),
])

const APPROVABLE_STATUSES: ReceiptStatus[] = [
  'pending_review',
  'suspect_fake',
  'error',
]
const REJECTABLE_STATUSES: ReceiptStatus[] = [
  'pending_review',
  'suspect_fake',
  'error',
]

function serializeReceipt(row: PaymentReceiptRow) {
  const out: Record<string, unknown> = { ...row }
  delete out.raw_ai_json
  delete out.ctwa_clid
  return out
}

async function loadReceipt(accountId: string, id: string) {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('payment_receipts')
    .select('*')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  return { db, row: (data as PaymentReceiptRow | null) ?? null, error }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('agent')
    const limit = checkRateLimit(`payments-review:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json(
        { error: 'Identificador de comprobante inválido.' },
        { status: 400 },
      )
    }

    const rawBody = await request.json().catch(() => null)
    const parsed = reviewSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Cuerpo de solicitud inválido.',
          details: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 },
      )
    }
    const input = parsed.data

    const loaded = await loadReceipt(ctx.accountId, id)
    if (loaded.error) {
      return paymentsRouteErrorResponse({
        route: 'receipts/review',
        action: 'load receipt',
        fallbackMessage: 'No se pudo cargar el comprobante.',
        fallbackCode: 'payments_receipt_load_failed',
        error: loaded.error,
      })
    }
    const receipt = loaded.row
    if (!receipt) {
      return NextResponse.json(
        { error: 'Comprobante no encontrado.' },
        { status: 404 },
      )
    }
    const db = loaded.db
    const nowIso = new Date().toISOString()

    if (input.action === 'approve') {
      if (receipt.status === 'approved') {
        return NextResponse.json(
          { error: 'El comprobante ya está aprobado.', code: 'already_approved' },
          { status: 409 },
        )
      }
      if (!APPROVABLE_STATUSES.includes(receipt.status)) {
        return NextResponse.json(
          {
            error: `No se puede aprobar un comprobante en estado ${receipt.status}.`,
            code: 'invalid_status',
          },
          { status: 409 },
        )
      }

      let amount = normalizeAmountValue(receipt.amount)
      if (input.amount !== undefined) {
        const corrected = normalizeAmountValue(input.amount)
        if (
          corrected === null ||
          !Number.isFinite(corrected) ||
          corrected <= 0 ||
          corrected > 999_999_999_999.99
        ) {
          return NextResponse.json(
            { error: 'El importe corregido es inválido.', code: 'invalid_amount' },
            { status: 400 },
          )
        }
        amount = corrected
      }
      if (amount === null || !Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json(
          {
            error: 'El comprobante no tiene un importe válido; enviá una corrección.',
            code: 'amount_required',
          },
          { status: 400 },
        )
      }

      const eventId = receipt.capi_event_id ?? `wacrm:receipt:${receipt.id}`
      const eventTime = receipt.capi_event_time ?? nowIso

      const { data: updatedData, error: updateErr } = await db
        .from('payment_receipts')
        .update({
          status: 'approved',
          amount,
          rejection_reason: null,
          processing_error: null,
          reviewed_by: ctx.userId,
          reviewed_at: nowIso,
          capi_event_id: eventId,
          capi_event_time: eventTime,
          capi_next_attempt_at: nowIso,
          capi_permanent_error: false,
          updated_at: nowIso,
        })
        .eq('id', receipt.id)
        .eq('account_id', ctx.accountId)
        .in('status', APPROVABLE_STATUSES)
        .select('*')
        .maybeSingle()

      if (updateErr || !updatedData) {
        if (updateErr) {
          const code = (updateErr as { code?: string }).code
          if (code === '23505') {
            return NextResponse.json(
              {
                error: 'Otra compra ya usa el mismo identificador de operación.',
                code: 'duplicate_operation',
              },
              { status: 409 },
            )
          }
          console.error('[payments/review] approve error:', updateErr.message)
          return NextResponse.json(
            { error: 'No se pudo aprobar el comprobante.' },
            { status: 500 },
          )
        }
        return NextResponse.json(
          {
            error: 'El comprobante cambió de estado; recargá e intentá nuevamente.',
            code: 'status_conflict',
          },
          { status: 409 },
        )
      }

      const updated = updatedData as PaymentReceiptRow
      scheduleAfter(async () => {
        await dispatchReceiptCapi({
          db,
          receiptId: updated.id,
          accountId: ctx.accountId,
        })
      })

      return NextResponse.json({ receipt: serializeReceipt(updated) })
    }

    if (input.action === 'reject') {
      if (receipt.status === 'rejected') {
        return NextResponse.json({ receipt: serializeReceipt(receipt) })
      }
      if (receipt.status === 'approved') {
        return NextResponse.json(
          {
            error: 'No se puede rechazar un comprobante ya aprobado.',
            code: 'cannot_reject_approved',
          },
          { status: 409 },
        )
      }
      if (!REJECTABLE_STATUSES.includes(receipt.status)) {
        return NextResponse.json(
          {
            error: `No se puede rechazar un comprobante en estado ${receipt.status}.`,
            code: 'invalid_status',
          },
          { status: 409 },
        )
      }

      const reason = input.reason?.trim() || 'manual_rejection'
      const { data: updatedData, error: updateErr } = await db
        .from('payment_receipts')
        .update({
          status: 'rejected',
          rejection_reason: reason.slice(0, 500),
          reviewed_by: ctx.userId,
          reviewed_at: nowIso,
          capi_next_attempt_at: null,
          updated_at: nowIso,
        })
        .eq('id', receipt.id)
        .eq('account_id', ctx.accountId)
        .in('status', REJECTABLE_STATUSES)
        .select('*')
        .maybeSingle()

      if (updateErr) {
        console.error('[payments/review] reject error:', updateErr.message)
        return NextResponse.json(
          { error: 'No se pudo rechazar el comprobante.' },
          { status: 500 },
        )
      }
      if (!updatedData) {
        return NextResponse.json(
          {
            error: 'El comprobante cambió de estado; recargá e intentá nuevamente.',
            code: 'status_conflict',
          },
          { status: 409 },
        )
      }
      // No Purchase event is scheduled/sent for a rejected receipt.
      return NextResponse.json({
        receipt: serializeReceipt(updatedData as PaymentReceiptRow),
      })
    }

    // retry_capi
    if (receipt.status !== 'approved') {
      return NextResponse.json(
        {
          error: 'Solo se puede reintentar CAPI de un comprobante aprobado.',
          code: 'receipt_not_approved',
        },
        { status: 409 },
      )
    }
    if (receipt.capi_sent) {
      return NextResponse.json(
        { error: 'El evento ya fue enviado a Meta.', code: 'already_sent' },
        { status: 409 },
      )
    }
    if (!receipt.capi_event_id) {
      return NextResponse.json(
        {
          error: 'El comprobante no tiene un evento CAPI asociado.',
          code: 'missing_capi_event',
        },
        { status: 409 },
      )
    }
    if (
      receipt.capi_locked_until &&
      new Date(receipt.capi_locked_until).getTime() > Date.now()
    ) {
      return NextResponse.json(
        { error: 'Ya hay un envío CAPI en curso.', code: 'send_in_progress' },
        { status: 409 },
      )
    }

    const { data: updatedData, error: updateErr } = await db
      .from('payment_receipts')
      .update({
        capi_next_attempt_at: nowIso,
        capi_permanent_error: false,
        capi_attempts: 0,
        capi_locked_until: null,
        capi_last_error: null,
        updated_at: nowIso,
      })
      .eq('id', receipt.id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'approved')
      .eq('capi_sent', false)
      .or(`capi_locked_until.is.null,capi_locked_until.lt.${nowIso}`)
      .select('*')
      .maybeSingle()

    if (updateErr) {
      console.error('[payments/review] retry_capi error:', updateErr.message)
      return NextResponse.json(
        { error: 'No se pudo programar el reintento CAPI.' },
        { status: 500 },
      )
    }
    if (!updatedData) {
      return NextResponse.json(
        {
          error: 'El envío CAPI no se pudo programar (estado o bloqueo cambiante).',
          code: 'retry_conflict',
        },
        { status: 409 },
      )
    }

    const updated = updatedData as PaymentReceiptRow
    scheduleAfter(async () => {
      await dispatchReceiptCapi({
        db,
        receiptId: updated.id,
        accountId: ctx.accountId,
      })
    })
    return NextResponse.json({ receipt: serializeReceipt(updated) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
