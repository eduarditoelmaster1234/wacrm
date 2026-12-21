export type PaymentsApiErrorKind =
  | 'unavailable_schema'
  | 'encryption_misconfigured'
  | 'unauthorized'
  | 'forbidden'
  | 'server'
  | 'network'
  | 'unexpected';

export interface PaymentsApiFailure {
  kind: PaymentsApiErrorKind;
  status: number | null;
  code: string | null;
  message: string | null;
}

export interface PaymentsApiErrorBody {
  error: string | null;
  code: string | null;
}

export function readPaymentsApiError(data: unknown): PaymentsApiErrorBody {
  if (!data || typeof data !== 'object') return { error: null, code: null };
  const body = data as { error?: unknown; code?: unknown };
  const error =
    typeof body.error === 'string' && body.error.trim()
      ? body.error.trim()
      : null;
  const code =
    typeof body.code === 'string' && body.code.trim() ? body.code.trim() : null;
  return { error, code };
}

export function classifyPaymentsHttpFailure(
  status: number,
  data: unknown
): PaymentsApiFailure {
  const { error, code } = readPaymentsApiError(data);
  let kind: PaymentsApiErrorKind = 'unexpected';
  if (status === 401) kind = 'unauthorized';
  else if (status === 403) kind = 'forbidden';
  else if (code === 'payments_schema_missing') kind = 'unavailable_schema';
  else if (code === 'payments_encryption_config_error') {
    kind = 'encryption_misconfigured';
  } else if (status >= 500) kind = 'server';
  else if (status >= 400) kind = 'server';

  return { kind, status, code, message: error };
}

export function networkPaymentsFailure(): PaymentsApiFailure {
  return { kind: 'network', status: null, code: null, message: null };
}

export function unexpectedPaymentsFailure(): PaymentsApiFailure {
  return { kind: 'unexpected', status: null, code: null, message: null };
}

export function paymentsFailureDiagnostic(
  failure: PaymentsApiFailure
): string | null {
  if (failure.code) return failure.code;
  if (failure.status !== null) return `HTTP ${failure.status}`;
  return null;
}
