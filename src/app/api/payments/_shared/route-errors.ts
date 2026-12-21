import { NextResponse } from 'next/server';

interface RouteErrorLike {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  name?: unknown;
}

const SCHEMA_ERROR_CODES = new Set([
  '42P01', // undefined_table
  '42703', // undefined_column
  'PGRST204', // column not found in PostgREST schema cache
  'PGRST205', // table not found in PostgREST schema cache
  'PGRST106', // schema not exposed
]);

function asRouteError(error: unknown): RouteErrorLike | null {
  return error && typeof error === 'object' ? (error as RouteErrorLike) : null;
}

export function isPaymentsSchemaError(error: unknown): boolean {
  const code = asRouteError(error)?.code;
  return typeof code === 'string' && SCHEMA_ERROR_CODES.has(code);
}

export function isEncryptionConfigError(error: unknown): boolean {
  const err = asRouteError(error);
  return err?.name === 'EncryptionConfigError';
}

/**
 * Server-side diagnostics for payments routes. Logs the endpoint, error
 * code and original PostgreSQL/PostgREST message without bodies, tokens,
 * encrypted values or receipt data.
 */
export function logPaymentsRouteError(
  route: string,
  action: string,
  error: unknown
): void {
  const err = asRouteError(error);
  const message =
    typeof err?.message === 'string'
      ? err.message
      : error instanceof Error
        ? error.message
        : String(error);
  console.error(`[payments/${route}] ${action} failed`, {
    code: typeof err?.code === 'string' ? err.code : null,
    message,
    details: typeof err?.details === 'string' ? err.details : null,
    hint: typeof err?.hint === 'string' ? err.hint : null,
  });
}

export function paymentsRouteErrorResponse(args: {
  route: string;
  action: string;
  fallbackMessage: string;
  fallbackCode: string;
  error?: unknown;
  status?: number;
}): NextResponse {
  const { route, action, fallbackMessage, fallbackCode, error } = args;
  if (error !== undefined) logPaymentsRouteError(route, action, error);

  if (error !== undefined && isPaymentsSchemaError(error)) {
    return NextResponse.json(
      {
        error:
          'El módulo de comprobantes no está inicializado en la base de datos.',
        code: 'payments_schema_missing',
      },
      { status: 500 }
    );
  }

  return NextResponse.json(
    { error: fallbackMessage, code: fallbackCode },
    { status: args.status ?? 500 }
  );
}

export function paymentsEncryptionErrorResponse(
  route: string,
  action: string,
  error?: unknown
): NextResponse {
  if (error !== undefined) logPaymentsRouteError(route, action, error);
  return NextResponse.json(
    {
      error: 'La configuración de cifrado del servidor no está disponible.',
      code: 'payments_encryption_config_error',
    },
    { status: 500 }
  );
}
