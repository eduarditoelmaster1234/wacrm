import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';

import {
  classifyPaymentsHttpFailure,
  networkPaymentsFailure,
  paymentsFailureDiagnostic,
  readPaymentsApiError,
} from '@/lib/payments-ui/api-error';

import { PaymentsFailureAlert } from './payments-failure-alert';

function render(node: React.ReactNode) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
}

describe('payments API error classification', () => {
  it('maps safe backend codes and statuses to distinct UI states', () => {
    expect(
      classifyPaymentsHttpFailure(500, {
        error:
          'El módulo de comprobantes no está inicializado en la base de datos.',
        code: 'payments_schema_missing',
      })
    ).toMatchObject({
      kind: 'unavailable_schema',
      status: 500,
      code: 'payments_schema_missing',
    });
    expect(
      classifyPaymentsHttpFailure(500, {
        error: 'No se pudo guardar.',
        code: 'payments_encryption_config_error',
      }).kind
    ).toBe('encryption_misconfigured');
    expect(classifyPaymentsHttpFailure(403, { error: 'Forbidden' }).kind).toBe(
      'forbidden'
    );
    expect(
      classifyPaymentsHttpFailure(401, { error: 'Unauthorized' }).kind
    ).toBe('unauthorized');
    expect(classifyPaymentsHttpFailure(500, { error: 'Boom' }).kind).toBe(
      'server'
    );
    expect(
      paymentsFailureDiagnostic(
        classifyPaymentsHttpFailure(500, {
          code: 'payments_schema_missing',
        })
      )
    ).toBe('payments_schema_missing');
    expect(paymentsFailureDiagnostic(networkPaymentsFailure())).toBeNull();
    expect(
      readPaymentsApiError({ error: '  detail  ', code: '  c  ' })
    ).toEqual({
      error: 'detail',
      code: 'c',
    });
  });
});

describe('PaymentsFailureAlert', () => {
  it('renders a clear schema error with migration guidance, code and retry', () => {
    const html = render(
      <PaymentsFailureAlert
        failure={{
          kind: 'unavailable_schema',
          status: 500,
          code: 'payments_schema_missing',
          message:
            'El módulo de comprobantes no está inicializado en la base de datos.',
        }}
        onRetry={() => {}}
      />
    );

    expect(html).toContain('Receipts module not initialized');
    expect(html).toContain('Apply migration 071 and try again.');
    expect(html).toContain('payments_schema_missing');
    expect(html).toContain('Try again');
    expect(html).not.toContain('Server error');
  });

  it('renders a distinct server error without repeating the generic title', () => {
    const html = render(
      <PaymentsFailureAlert
        failure={{
          kind: 'server',
          status: 500,
          code: 'payments_receipts_list_failed',
          message: 'No se pudieron listar los comprobantes.',
        }}
        onRetry={() => {}}
      />
    );

    expect(html).toContain('Server error');
    expect(html).toContain(
      'The server could not complete the request. Check the server logs for more details.'
    );
    expect(html).toContain('payments_receipts_list_failed');
    expect(html).toContain('No se pudieron listar los comprobantes.');
  });
});
