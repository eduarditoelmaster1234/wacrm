import { NextResponse } from 'next/server'
import { z } from 'zod'

import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { paymentsRouteErrorResponse } from '../_shared/route-errors'

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const querySchema = z.object({
  status: z
    .enum([
      'processing',
      'approved',
      'pending_review',
      'duplicate',
      'suspect_fake',
      'rejected',
      'error',
    ])
    .optional(),
  conversation_id: z.string().regex(UUID_RE, 'conversation_id inválido').optional(),
  contact_id: z.string().regex(UUID_RE, 'contact_id inválido').optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

// Explicit columns: never expose raw_ai_json, ctwa_clid or CAPI response
// bodies in the normal listing.
const RECEIPT_LIST_COLUMNS = [
  'id',
  'account_id',
  'conversation_id',
  'contact_id',
  'message_id',
  'image_sha256',
  'media_url',
  'mime_type',
  'file_size_bytes',
  'status',
  'rejection_reason',
  'processing_error',
  'amount',
  'currency',
  'sender_name',
  'sender_cuit',
  'receiver_name',
  'receiver_alias_or_cbu',
  'operation_id',
  'wallet_or_bank',
  'receipt_datetime',
  'is_receipt',
  'visual_tampering_flags',
  'confidence_score',
  'duplicate_of_receipt_id',
  'capi_event_id',
  'capi_sent',
  'capi_sent_at',
  'capi_last_error',
  'capi_permanent_error',
  'waba_id',
  'reviewed_by',
  'reviewed_at',
  'created_at',
  'updated_at',
].join(', ')

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('viewer')

    const url = new URL(request.url)
    const rawParams: Record<string, string> = {}
    for (const [key, value] of url.searchParams.entries()) {
      if (value !== '') rawParams[key] = value
    }
    const parsed = querySchema.safeParse(rawParams)
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Parámetros de consulta inválidos.',
          details: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 },
      )
    }
    const params = parsed.data

    let fromIso: string | null = null
    let toIso: string | null = null
    if (params.from) {
      const ms = Date.parse(params.from)
      if (!Number.isFinite(ms)) {
        return NextResponse.json(
          { error: 'El parámetro from no es una fecha válida.' },
          { status: 400 },
        )
      }
      fromIso = new Date(ms).toISOString()
    }
    if (params.to) {
      const ms = Date.parse(params.to)
      if (!Number.isFinite(ms)) {
        return NextResponse.json(
          { error: 'El parámetro to no es una fecha válida.' },
          { status: 400 },
        )
      }
      toIso = new Date(ms).toISOString()
    }
    if (fromIso && toIso && fromIso > toIso) {
      return NextResponse.json(
        { error: 'El rango de fechas es inválido (from > to).' },
        { status: 400 },
      )
    }

    let query = supabase
      .from('payment_receipts')
      .select(RECEIPT_LIST_COLUMNS, { count: 'exact' })
      .eq('account_id', accountId)

    if (params.status) query = query.eq('status', params.status)
    if (params.conversation_id) {
      query = query.eq('conversation_id', params.conversation_id)
    }
    if (params.contact_id) query = query.eq('contact_id', params.contact_id)
    if (fromIso) query = query.gte('created_at', fromIso)
    if (toIso) query = query.lte('created_at', toIso)

    const offset = (params.page - 1) * params.limit
    query = query
      .order('created_at', { ascending: false })
      .range(offset, offset + params.limit - 1)

    const { data, error, count } = await query
    if (error) {
      return paymentsRouteErrorResponse({
        route: 'receipts',
        action: 'GET list',
        fallbackMessage: 'No se pudieron listar los comprobantes.',
        fallbackCode: 'payments_receipts_list_failed',
        error,
      })
    }

    return NextResponse.json({
      receipts: data ?? [],
      pagination: {
        page: params.page,
        limit: params.limit,
        total: typeof count === 'number' ? count : (data?.length ?? 0),
      },
    })
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return toErrorResponse(err)
    }
    return paymentsRouteErrorResponse({
      route: 'receipts',
      action: 'GET',
      fallbackMessage: 'No se pudieron listar los comprobantes.',
      fallbackCode: 'payments_receipts_list_failed',
      error: err,
    })
  }
}
