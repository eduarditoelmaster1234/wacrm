import crypto from 'node:crypto'
import { metaApiBase, metaApiVersion } from '@/lib/whatsapp/meta-version'

// ============================================================
// Meta Conversions API for Business Messaging (WhatsApp)
//
// Official endpoint:
//   POST https://graph.facebook.com/{version}/{dataset_id}/events
//
// Required Meta permissions (documented):
//   - whatsapp_business_management
//   - whatsapp_business_manage_events
//   - Marketing API Access Tier (Full/Advanced) for the app
// Token: a Business Integration System User token, Embedded Signup token
// or User token with those permissions.
//
// Attribution:
//   - Prefer unhashed `ctwa_clid` from the inbound referral object.
//   - Without ctwa_clid, send hashed `ph` (SHA-256 of normalized E.164
//     digits: symbols/letters/leading zeros removed, country code kept)
//     plus the WABA id. Never invent identifiers.
// ============================================================

export const META_CAPI_MIN_VERSION_MAJOR = 21
export const CAPI_REQUEST_TIMEOUT_MS = 15_000

export type MetaCapiErrorCode =
  | 'unsupported_api_version'
  | 'invalid_config'
  | 'invalid_token'
  | 'permission_denied'
  | 'rate_limited'
  | 'timeout'
  | 'network_error'
  | 'provider_unavailable'
  | 'invalid_request'
  | 'dataset_not_found'
  | 'dataset_waba_mismatch'
  | 'missing_user_identity'
  | 'meta_rejected'
  | 'invalid_currency'
  | 'invalid_amount'
  | 'provider_error'

export class MetaCapiError extends Error {
  readonly code: MetaCapiErrorCode
  readonly retryable: boolean
  readonly httpStatus: number | null
  readonly metaCode: number | null
  readonly metaSubcode: number | null
  readonly fbtraceId: string | null

  constructor(
    code: MetaCapiErrorCode,
    message: string,
    opts: {
      retryable?: boolean
      httpStatus?: number | null
      metaCode?: number | null
      metaSubcode?: number | null
      fbtraceId?: string | null
    } = {},
  ) {
    super(message)
    this.name = 'MetaCapiError'
    this.code = code
    this.retryable = opts.retryable ?? false
    this.httpStatus = opts.httpStatus ?? null
    this.metaCode = opts.metaCode ?? null
    this.metaSubcode = opts.metaSubcode ?? null
    this.fbtraceId = opts.fbtraceId ?? null
  }
}

/**
 * Validate the Graph API version reused from WACRM's meta-version.ts.
 * Business Messaging CAPI requires v21+ (current Meta docs use v27.0;
 * set META_API_VERSION=v27.0 if your app has migrated).
 */
export function assertMetaCapiVersion(version: string = metaApiVersion()): string {
  const match = /^v(\d{1,3})\.(\d)$/.exec(version)
  if (!match || Number(match[1]) < META_CAPI_MIN_VERSION_MAJOR) {
    throw new MetaCapiError(
      'unsupported_api_version',
      `La versión de Graph API ${version} no soporta Conversions API for Business Messaging (mínimo v${META_CAPI_MIN_VERSION_MAJOR}.0).`,
      { retryable: false, httpStatus: 400 },
    )
  }
  return version
}

export function metaCapiBase(version: string = metaApiVersion()): string {
  const valid = assertMetaCapiVersion(version)
  return metaApiBase(valid)
}

// ------------------------------------------------------------
// Sanitization — never persist tokens/secrets
// ------------------------------------------------------------
const SENSITIVE_KEY_PATTERN = /token|secret|authorization|api[_-]?key|password|cookie/i

export function sanitizeCapiResponse(value: unknown, accessToken?: string | null): unknown {
  const seen = new WeakSet<object>()
  const walk = (input: unknown, depth: number): unknown => {
    if (input === null || input === undefined) return input
    if (typeof input === 'string') {
      let text = input.length > 2000 ? `${input.slice(0, 2000)}…` : input
      if (accessToken && accessToken.length > 0) {
        text = text.split(accessToken).join('[redacted]')
      }
      return text
    }
    if (typeof input !== 'object') return input
    if (depth > 6) return '[truncated]'
    if (seen.has(input as object)) return '[circular]'
    seen.add(input as object)
    if (Array.isArray(input)) {
      return input.slice(0, 50).map((item) => walk(item, depth + 1))
    }
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[redacted]'
      } else {
        out[key] = walk(val, depth + 1)
      }
    }
    return out
  }
  return walk(value, 0)
}

// ------------------------------------------------------------
// Identity helpers
// ------------------------------------------------------------
export function normalizeCapiPhone(phone: string | null | undefined): string | null {
  if (!phone) return null
  let digits = phone.replace(/\D/g, '')
  // Meta: remove symbols, letters and leading zeros; include country code.
  digits = digits.replace(/^0+/, '')
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null
  return digits
}

export function hashCapiPhone(normalizedPhone: string): string {
  return crypto.createHash('sha256').update(normalizedPhone).digest('hex')
}

export function cleanCtwaClid(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  // Opaque Meta-issued click id: never hash it, never alter it.
  return trimmed.length <= 512 ? trimmed : null
}

export interface CapiUserData {
  whatsapp_business_account_id: string
  ctwa_clid?: string
  ph?: string[]
  whatsapp_phone_number_id?: string
}

export function buildCapiUserData(args: {
  wabaId: string | null | undefined
  ctwaClid?: string | null
  phone?: string | null
  phoneNumberId?: string | null
}): CapiUserData {
  const wabaId = args.wabaId?.trim()
  if (!wabaId) {
    throw new MetaCapiError(
      'invalid_config',
      'Falta el WhatsApp Business Account ID (WABA) para enviar el evento.',
      { retryable: false },
    )
  }

  const ctwa = cleanCtwaClid(args.ctwaClid)
  if (ctwa) {
    return {
      whatsapp_business_account_id: wabaId,
      ctwa_clid: ctwa,
    }
  }

  const phone = normalizeCapiPhone(args.phone)
  if (!phone) {
    throw new MetaCapiError(
      'missing_user_identity',
      'El comprobante no tiene ctwa_clid ni un teléfono normalizable para atribuir el evento.',
      { retryable: false },
    )
  }

  const userData: CapiUserData = {
    whatsapp_business_account_id: wabaId,
    ph: [hashCapiPhone(phone)],
  }
  const phoneNumberId = args.phoneNumberId?.trim()
  if (phoneNumberId) {
    userData.whatsapp_phone_number_id = phoneNumberId
  }
  return userData
}

// ------------------------------------------------------------
// Payload builder
// ------------------------------------------------------------
export interface CapiPurchasePayloadArgs {
  eventId: string
  eventTime: Date
  value: number
  currency: string
  wabaId: string | null | undefined
  ctwaClid?: string | null
  phone?: string | null
  phoneNumberId?: string | null
  testEventCode?: string | null
}

export function buildCapiPurchasePayload(args: CapiPurchasePayloadArgs): {
  data: Array<Record<string, unknown>>
  test_event_code?: string
} {
  const eventId = args.eventId?.trim()
  if (!eventId) {
    throw new MetaCapiError('invalid_config', 'capi_event_id es obligatorio.', {
      retryable: false,
    })
  }
  const timeMs = args.eventTime instanceof Date ? args.eventTime.getTime() : NaN
  if (!Number.isFinite(timeMs) || timeMs <= 0) {
    throw new MetaCapiError('invalid_request', 'event_time inválido.', {
      retryable: false,
    })
  }
  const value = Number(args.value)
  if (!Number.isFinite(value) || value < 0) {
    throw new MetaCapiError('invalid_amount', 'El importe del evento es inválido.', {
      retryable: false,
    })
  }
  const currency = (args.currency ?? '').trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new MetaCapiError(
      'invalid_currency',
      'La moneda del evento debe ser un código ISO 4217 de 3 letras.',
      { retryable: false },
    )
  }

  const userData = buildCapiUserData({
    wabaId: args.wabaId,
    ctwaClid: args.ctwaClid,
    phone: args.phone,
    phoneNumberId: args.phoneNumberId,
  })

  const event = {
    event_name: 'Purchase',
    event_time: Math.floor(timeMs / 1000),
    event_id: eventId,
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: userData,
    custom_data: {
      value,
      currency,
    },
  }

  const payload: {
    data: Array<Record<string, unknown>>
    test_event_code?: string
  } = { data: [event] }

  const testCode = args.testEventCode?.trim()
  if (testCode) {
    payload.test_event_code = testCode
  }
  return payload
}

// ------------------------------------------------------------
// HTTP plumbing
// ------------------------------------------------------------
interface MetaErrorEnvelope {
  error?: {
    message?: string
    code?: number
    error_subcode?: number
    type?: string
    fbtrace_id?: string
  }
}

async function readJsonSafe(res: Response): Promise<{
  data: Record<string, unknown> | null
  text: string
}> {
  let text = ''
  try {
    text = await res.text()
  } catch {
    return { data: null, text: '' }
  }
  if (!text) return { data: null, text: '' }
  try {
    const parsed = JSON.parse(text) as unknown
    return {
      data:
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null,
      text,
    }
  } catch {
    return { data: null, text }
  }
}

function classifyMetaHttpError(args: {
  status: number
  envelope: MetaErrorEnvelope['error'] | undefined
  fallbackDetail: string
  accessToken?: string | null
}): MetaCapiError {
  const { status, envelope } = args
  const metaCode = typeof envelope?.code === 'number' ? envelope.code : null
  const subcode =
    typeof envelope?.error_subcode === 'number' ? envelope.error_subcode : null
  const fbtraceId = envelope?.fbtrace_id ?? null
  let message = envelope?.message?.trim() || args.fallbackDetail || `HTTP ${status}`
  if (args.accessToken) {
    message = message.split(args.accessToken).join('[redacted]')
  }
  message = message.slice(0, 500)

  const common = {
    httpStatus: status,
    metaCode,
    metaSubcode: subcode,
    fbtraceId,
  }

  const isOAuthException = envelope?.type === 'OAuthException'
  const isRateLimit =
    status === 429 ||
    metaCode === 4 ||
    metaCode === 17 ||
    metaCode === 32 ||
    metaCode === 613 ||
    metaCode === 80001 ||
    (isOAuthException && /rate|limit/i.test(message))

  if (status === 401 || metaCode === 190 || (isOAuthException && !isRateLimit)) {
    return new MetaCapiError(
      'invalid_token',
      `Meta rechazó el token de acceso: ${message}`,
      { ...common, retryable: false },
    )
  }
  if (
    status === 403 ||
    metaCode === 10 ||
    metaCode === 200 ||
    metaCode === 294 ||
    /permission|permiso/i.test(message)
  ) {
    return new MetaCapiError(
      'permission_denied',
      `Meta denegó permisos para enviar el evento: ${message}`,
      { ...common, retryable: false },
    )
  }
  if (isRateLimit) {
    return new MetaCapiError(
      'rate_limited',
      `Meta limitó las solicitudes: ${message}`,
      { ...common, retryable: true },
    )
  }
  if (status === 408) {
    return new MetaCapiError('timeout', `Meta agotó el tiempo: ${message}`, {
      ...common,
      retryable: true,
    })
  }
  if (status >= 500) {
    return new MetaCapiError(
      'provider_unavailable',
      `Meta no está disponible (HTTP ${status}): ${message}`,
      { ...common, retryable: true },
    )
  }
  if (status === 404) {
    return new MetaCapiError(
      'dataset_not_found',
      `Meta no encontró el dataset: ${message}`,
      { ...common, retryable: false },
    )
  }
  if (status === 400 || status === 422) {
    return new MetaCapiError(
      'invalid_request',
      `Meta rechazó la solicitud: ${message}`,
      { ...common, retryable: false },
    )
  }
  return new MetaCapiError('provider_error', `Meta devolvió un error: ${message}`, {
    ...common,
    retryable: false,
  })
}

function metaHttpError(res: Response, accessToken?: string | null): Promise<MetaCapiError> {
  return readJsonSafe(res).then(({ data, text }) => {
    const envelope = (data as MetaErrorEnvelope | null)?.error
    return classifyMetaHttpError({
      status: res.status,
      envelope,
      fallbackDetail: text.slice(0, 500),
      accessToken,
    })
  })
}

function networkMetaError(err: unknown): MetaCapiError {
  const name =
    err && typeof err === 'object' ? (err as { name?: string }).name : undefined
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new MetaCapiError('timeout', 'La solicitud a Meta agotó el tiempo.', {
      retryable: true,
    })
  }
  const message = err instanceof Error ? err.message : String(err)
  return new MetaCapiError(
    'network_error',
    `No se pudo conectar con Meta: ${message}`,
    { retryable: true },
  )
}

// ------------------------------------------------------------
// Send Purchase event
// ------------------------------------------------------------
export interface SendPurchaseEventArgs extends CapiPurchasePayloadArgs {
  datasetId: string
  accessToken: string
  apiVersion?: string
  timeoutMs?: number
  /** Test seam. Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch
}

export interface SendPurchaseEventResult {
  eventsReceived: number
  fbtraceId: string | null
  httpStatus: number
  /** Sanitized Meta body, safe to persist in capi_response. */
  response: unknown
}

export async function sendPurchaseEvent(
  args: SendPurchaseEventArgs,
): Promise<SendPurchaseEventResult> {
  const datasetId = args.datasetId?.trim()
  if (!datasetId || !/^[A-Za-z0-9._-]{1,128}$/.test(datasetId)) {
    throw new MetaCapiError(
      'invalid_config',
      'El Dataset ID de Meta es obligatorio y debe ser válido.',
      { retryable: false },
    )
  }
  const accessToken = args.accessToken?.trim()
  if (!accessToken) {
    throw new MetaCapiError('invalid_config', 'Falta el token de Meta CAPI.', {
      retryable: false,
    })
  }

  const version = args.apiVersion ?? metaApiVersion()
  const base = metaCapiBase(version)
  const payload = buildCapiPurchasePayload(args)
  const timeoutMs =
    Number.isFinite(args.timeoutMs) && (args.timeoutMs as number) > 0
      ? Math.min(Math.max(Math.floor(args.timeoutMs as number), 1000), 60_000)
      : CAPI_REQUEST_TIMEOUT_MS
  const fetchImpl = args.fetchImpl ?? fetch

  let res: Response
  try {
    res = await fetchImpl(
      `${base}/${encodeURIComponent(datasetId)}/events`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      },
    )
  } catch (err) {
    throw networkMetaError(err)
  }

  const { data, text } = await readJsonSafe(res)
  if (!res.ok) {
    const envelope = (data as MetaErrorEnvelope | null)?.error
    throw classifyMetaHttpError({
      status: res.status,
      envelope,
      fallbackDetail: text.slice(0, 500),
      accessToken,
    })
  }

  const eventsReceived =
    typeof data?.events_received === 'number' ? data.events_received : null
  if (eventsReceived === null || eventsReceived < 1) {
    throw new MetaCapiError(
      'meta_rejected',
      'Meta respondió HTTP 200 pero no confirmó ningún evento recibido.',
      {
        retryable: false,
        httpStatus: res.status,
        fbtraceId:
          typeof data?.fbtrace_id === 'string' ? data.fbtrace_id : null,
      },
    )
  }

  return {
    eventsReceived,
    fbtraceId: typeof data?.fbtrace_id === 'string' ? data.fbtrace_id : null,
    httpStatus: res.status,
    response: sanitizeCapiResponse(data ?? {}, accessToken),
  }
}

// ------------------------------------------------------------
// Connection test (Dataset API)
// ------------------------------------------------------------
export interface VerifyCapiConnectionArgs {
  datasetId: string
  accessToken: string
  wabaId?: string | null
  apiVersion?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export interface VerifyCapiConnectionResult {
  dataset: { id: string; name: string | null }
  wabaDatasetId: string | null
  wabaChecked: boolean
}

export async function verifyCapiConnection(
  args: VerifyCapiConnectionArgs,
): Promise<VerifyCapiConnectionResult> {
  const datasetId = args.datasetId?.trim()
  if (!datasetId || !/^[A-Za-z0-9._-]{1,128}$/.test(datasetId)) {
    throw new MetaCapiError(
      'invalid_config',
      'El Dataset ID de Meta es obligatorio y debe ser válido.',
      { retryable: false },
    )
  }
  const accessToken = args.accessToken?.trim()
  if (!accessToken) {
    throw new MetaCapiError('invalid_config', 'Falta el token de Meta CAPI.', {
      retryable: false,
    })
  }

  const base = metaCapiBase(args.apiVersion ?? metaApiVersion())
  const timeoutMs =
    Number.isFinite(args.timeoutMs) && (args.timeoutMs as number) > 0
      ? Math.min(Math.max(Math.floor(args.timeoutMs as number), 1000), 60_000)
      : CAPI_REQUEST_TIMEOUT_MS
  const fetchImpl = args.fetchImpl ?? fetch

  const getJson = async (url: string): Promise<Record<string, unknown>> => {
    let res: Response
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw networkMetaError(err)
    }
    const { data, text } = await readJsonSafe(res)
    if (!res.ok) {
      const envelope = (data as MetaErrorEnvelope | null)?.error
      throw classifyMetaHttpError({
        status: res.status,
        envelope,
        fallbackDetail: text.slice(0, 500),
        accessToken,
      })
    }
    if (!data) {
      throw new MetaCapiError(
        'invalid_request',
        'Meta devolvió una respuesta no JSON al verificar el dataset.',
        { retryable: false, httpStatus: res.status },
      )
    }
    return data
  }

  const datasetData = await getJson(
    `${base}/${encodeURIComponent(datasetId)}?fields=id,name`,
  )
  const returnedId = datasetData.id !== undefined ? String(datasetData.id) : datasetId
  if (returnedId !== datasetId) {
    throw new MetaCapiError(
      'dataset_not_found',
      'El dataset devuelto por Meta no coincide con el Dataset ID configurado.',
      { retryable: false },
    )
  }

  let wabaDatasetId: string | null = null
  let wabaChecked = false
  const wabaId = args.wabaId?.trim()
  if (wabaId) {
    wabaChecked = true
    const wabaData = await getJson(
      `${base}/${encodeURIComponent(wabaId)}/dataset`,
    )
    const id =
      wabaData.id !== undefined && wabaData.id !== null
        ? String(wabaData.id)
        : null
    if (!id) {
      throw new MetaCapiError(
        'invalid_config',
        'Meta no devolvió un dataset asociado al WhatsApp Business Account.',
        { retryable: false },
      )
    }
    wabaDatasetId = id
    if (id !== datasetId) {
      throw new MetaCapiError(
        'dataset_waba_mismatch',
        'El Dataset ID configurado no corresponde al WhatsApp Business Account de la cuenta.',
        { retryable: false },
      )
    }
  }

  return {
    dataset: {
      id: returnedId,
      name: typeof datasetData.name === 'string' ? datasetData.name : null,
    },
    wabaDatasetId,
    wabaChecked,
  }
}
