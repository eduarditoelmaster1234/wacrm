import { NextResponse } from 'next/server'
import { z } from 'zod'

import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import { normalizeCurrency } from '@/lib/payments/receipt-vision'
import { isReceiptAiProvider } from '@/lib/payments/receipt-ai-config'
import { recommendedReceiptAiModel } from '@/lib/payments/receipt-ai-models'
import { DEFAULT_MONTHLY_RECEIPT_LIMIT } from '@/lib/payments/limits'
import type { MetaCapiConfigRow } from '@/lib/payments/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  isEncryptionConfigError,
  paymentsEncryptionErrorResponse,
  paymentsRouteErrorResponse,
} from '../_shared/route-errors'

const putConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    dataset_id: z
      .string()
      .trim()
      .regex(/^[0-9]{1,32}$/, 'dataset_id debe ser un identificador numérico de Meta')
      .nullable()
      .optional(),
    access_token: z.string().trim().min(1).max(2048).optional(),
    clear_access_token: z.boolean().optional(),
    test_event_code: z.string().trim().max(128).nullable().optional(),
    default_currency: z.string().trim().min(3).max(3).optional(),
    approval_mode: z.enum(['auto', 'manual']).optional(),
    allowed_aliases: z
      .array(z.string().trim().min(1).max(200))
      .max(200)
      .optional(),
    max_receipt_age_hours: z.number().int().min(1).max(720).optional(),
    min_confidence_score: z.number().min(0).max(1).optional(),
    ai_provider: z
      .enum(['gemini', 'anthropic', 'openai'])
      .optional(),
    ai_api_key: z.string().trim().min(1).max(4096).optional(),
    clear_ai_api_key: z.boolean().optional(),
    plan_tier: z.string().trim().min(1).max(32).optional(),
    monthly_receipt_limit: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict()

export function serializeCapiConfig(row: MetaCapiConfigRow | null) {
  if (!row) {
    return {
      configured: false,
      enabled: false,
      dataset_id: null,
      test_event_code: null,
      default_currency: 'ARS',
      approval_mode: 'manual',
      allowed_aliases: [],
      max_receipt_age_hours: 24,
      min_confidence_score: 0.75,
      ai_provider: null,
      ai_model: null,
      plan_tier: 'free',
      monthly_receipt_limit: DEFAULT_MONTHLY_RECEIPT_LIMIT,
      receipts_used_this_month: 0,
      quota_reset_at: null,
      hasAccessToken: false,
      hasAiApiKey: false,
      created_at: null,
      updated_at: null,
    }
  }
  return {
    configured: true,
    enabled: row.enabled,
    dataset_id: row.dataset_id,
    test_event_code: row.test_event_code,
    default_currency: row.default_currency,
    approval_mode: row.approval_mode,
    allowed_aliases: row.allowed_aliases ?? [],
    max_receipt_age_hours: row.max_receipt_age_hours,
    min_confidence_score: Number(row.min_confidence_score ?? 0.75),
    ai_provider: isReceiptAiProvider(row.ai_provider) ? row.ai_provider : null,
    ai_model: isReceiptAiProvider(row.ai_provider)
      ? recommendedReceiptAiModel(row.ai_provider)
      : null,
    plan_tier: row.plan_tier,
    monthly_receipt_limit: row.monthly_receipt_limit,
    receipts_used_this_month: row.receipts_used_this_month,
    quota_reset_at: row.quota_reset_at,
    hasAccessToken: Boolean(row.access_token_encrypted),
    hasAiApiKey: Boolean(row.ai_api_key_encrypted),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const { data, error } = await supabaseAdmin()
      .from('meta_capi_configs')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) {
      return paymentsRouteErrorResponse({
        route: 'capi-config',
        action: 'GET load',
        fallbackMessage: 'No se pudo cargar la configuración.',
        fallbackCode: 'payments_config_load_failed',
        error,
      })
    }
    return NextResponse.json(serializeCapiConfig((data as MetaCapiConfigRow | null) ?? null))
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return toErrorResponse(err)
    }
    return paymentsRouteErrorResponse({
      route: 'capi-config',
      action: 'GET',
      fallbackMessage: 'No se pudo cargar la configuración.',
      fallbackCode: 'payments_config_load_failed',
      error: err,
    })
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const limit = checkRateLimit(`payments-config:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const parsed = putConfigSchema.safeParse(body)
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

    if (input.access_token && input.clear_access_token) {
      return NextResponse.json(
        { error: 'No se puede enviar y borrar el token al mismo tiempo.' },
        { status: 400 },
      )
    }
    if (input.ai_api_key && input.clear_ai_api_key) {
      return NextResponse.json(
        { error: 'No se puede enviar y borrar la clave de IA al mismo tiempo.' },
        { status: 400 },
      )
    }

    let normalizedCurrency: string | undefined
    if (input.default_currency !== undefined) {
      const cur = normalizeCurrency(input.default_currency)
      if (!cur) {
        return NextResponse.json(
          { error: 'default_currency debe ser un código ISO 4217 válido.' },
          { status: 400 },
        )
      }
      normalizedCurrency = cur
    }

    const db = supabaseAdmin()
    const { data: existingData, error: existingErr } = await db
      .from('meta_capi_configs')
      .select('*')
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (existingErr) {
      return paymentsRouteErrorResponse({
        route: 'capi-config',
        action: 'PUT load existing',
        fallbackMessage: 'No se pudo cargar la configuración.',
        fallbackCode: 'payments_config_load_failed',
        error: existingErr,
      })
    }
    const existing = (existingData as MetaCapiConfigRow | null) ?? null

    const patch: Record<string, unknown> = {}
    if (input.enabled !== undefined) patch.enabled = input.enabled
    if (input.dataset_id !== undefined) patch.dataset_id = input.dataset_id
    if (input.access_token !== undefined) {
      try {
        patch.access_token_encrypted = encrypt(input.access_token)
      } catch (err) {
        if (isEncryptionConfigError(err)) {
          return paymentsEncryptionErrorResponse(
            'capi-config',
            'PUT encrypt access token',
            err,
          )
        }
        return paymentsRouteErrorResponse({
          route: 'capi-config',
          action: 'PUT encrypt access token',
          fallbackMessage: 'No se pudo cifrar el token de acceso.',
          fallbackCode: 'payments_config_save_failed',
          error: err,
        })
      }
    }
    if (input.clear_access_token) patch.access_token_encrypted = null
    if (input.test_event_code !== undefined) {
      const code = input.test_event_code?.trim() ?? null
      patch.test_event_code = code || null
    }
    if (normalizedCurrency !== undefined) patch.default_currency = normalizedCurrency
    if (input.approval_mode !== undefined) patch.approval_mode = input.approval_mode
    if (input.allowed_aliases !== undefined) {
      patch.allowed_aliases = Array.from(
        new Set(input.allowed_aliases.map((a) => a.trim()).filter(Boolean)),
      )
    }
    if (input.max_receipt_age_hours !== undefined) {
      patch.max_receipt_age_hours = input.max_receipt_age_hours
    }
    if (input.min_confidence_score !== undefined) {
      patch.min_confidence_score = input.min_confidence_score
    }
    if (input.ai_provider !== undefined) {
      patch.ai_provider = input.ai_provider
      patch.ai_model = recommendedReceiptAiModel(input.ai_provider)
    }
    if (input.ai_api_key !== undefined) {
      try {
        patch.ai_api_key_encrypted = encrypt(input.ai_api_key)
      } catch (err) {
        if (isEncryptionConfigError(err)) {
          return paymentsEncryptionErrorResponse(
            'capi-config',
            'PUT encrypt AI key',
            err,
          )
        }
        return paymentsRouteErrorResponse({
          route: 'capi-config',
          action: 'PUT encrypt AI key',
          fallbackMessage: 'No se pudo cifrar la clave de IA.',
          fallbackCode: 'payments_config_save_failed',
          error: err,
        })
      }
    }
    if (input.clear_ai_api_key) patch.ai_api_key_encrypted = null
    if (input.plan_tier !== undefined) patch.plan_tier = input.plan_tier
    if (input.monthly_receipt_limit !== undefined) {
      patch.monthly_receipt_limit = input.monthly_receipt_limit
    }

    // Selecting a provider always requires a usable API key. Changing
    // provider requires entering a new key in the same request; never
    // reuse a key that belonged to another provider (or to a legacy
    // removed platform-provider row).
    if (input.ai_provider !== undefined) {
      const providerChanged = input.ai_provider !== existing?.ai_provider
      const providedKey =
        'ai_api_key_encrypted' in patch &&
        Boolean(patch.ai_api_key_encrypted)
      const explicitlyClearing = input.clear_ai_api_key === true
      if (providerChanged) {
        if (!providedKey) {
          return NextResponse.json(
            {
              error: 'Ingresá una API Key para el proveedor de IA seleccionado.',
              code: 'ai_api_key_required',
            },
            { status: 400 },
          )
        }
      } else if (!providedKey && !explicitlyClearing) {
        if (!existing?.ai_api_key_encrypted) {
          return NextResponse.json(
            {
              error: 'Ingresá una API Key para el proveedor de IA seleccionado.',
              code: 'ai_api_key_required',
            },
            { status: 400 },
          )
        }
      }
    }

    // Never allow accidental partial saves to enable an unconfigured
    // integration; validate the resulting state before writing. Clearing
    // credentials while the integration is enabled pauses it instead of
    // making credential removal impossible from the settings screen.
    const resultingEnabled =
      (patch.enabled as boolean | undefined) ?? existing?.enabled ?? false
    const resultingDataset =
      'dataset_id' in patch
        ? (patch.dataset_id as string | null)
        : existing?.dataset_id ?? null
    const resultingToken =
      'access_token_encrypted' in patch
        ? (patch.access_token_encrypted as string | null)
        : existing?.access_token_encrypted ?? null
    if (resultingEnabled && (!resultingDataset || !resultingToken)) {
      const credentialsCleared =
        input.clear_access_token === true || input.dataset_id === null
      if (credentialsCleared && input.enabled !== true) {
        patch.enabled = false
      } else {
        return NextResponse.json(
          {
            error: 'Para habilitar la integración se requieren Dataset ID y token de acceso.',
            code: 'capi_credentials_required',
          },
          { status: 400 },
        )
      }
    }

    // The reader also requires a valid own-provider AI configuration.
    // Removing the AI key while active pauses the reader; explicitly
    // enabling without credentials is rejected.
    const resultingAiProvider =
      'ai_provider' in patch
        ? (patch.ai_provider as string | null)
        : existing?.ai_provider ?? null
    const resultingAiKey =
      'ai_api_key_encrypted' in patch
        ? (patch.ai_api_key_encrypted as string | null)
        : existing?.ai_api_key_encrypted ?? null
    const aiConfigured =
      isReceiptAiProvider(resultingAiProvider) && Boolean(resultingAiKey)
    const readerEnabled =
      (patch.enabled as boolean | undefined) ?? existing?.enabled ?? false
    if (readerEnabled && !aiConfigured) {
      if (input.enabled === true) {
        return NextResponse.json(
          {
            error:
              'Para activar el lector, seleccioná un proveedor y configurá tu API Key.',
            code: 'ai_credentials_required',
          },
          { status: 400 },
        )
      }
      patch.enabled = false
    }

    let savedData: unknown
    if (existing) {
      const { data, error } = await db
        .from('meta_capi_configs')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('account_id', ctx.accountId)
        .select('*')
        .single()
      if (error) {
        return paymentsRouteErrorResponse({
          route: 'capi-config',
          action: 'PUT update',
          fallbackMessage: 'No se pudo guardar la configuración.',
          fallbackCode: 'payments_config_save_failed',
          error,
        })
      }
      savedData = data
    } else {
      const { data, error } = await db
        .from('meta_capi_configs')
        .insert({
          account_id: ctx.accountId,
          ...patch,
          monthly_receipt_limit:
            (patch.monthly_receipt_limit as number | undefined) ??
            DEFAULT_MONTHLY_RECEIPT_LIMIT,
        })
        .select('*')
        .single()
      if (error) {
        return paymentsRouteErrorResponse({
          route: 'capi-config',
          action: 'PUT insert',
          fallbackMessage: 'No se pudo guardar la configuración.',
          fallbackCode: 'payments_config_save_failed',
          error,
        })
      }
      savedData = data
    }

    return NextResponse.json(
      serializeCapiConfig((savedData as MetaCapiConfigRow | null) ?? null),
    )
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return toErrorResponse(err)
    }
    return paymentsRouteErrorResponse({
      route: 'capi-config',
      action: 'PUT',
      fallbackMessage: 'No se pudo guardar la configuración.',
      fallbackCode: 'payments_config_save_failed',
      error: err,
    })
  }
}
