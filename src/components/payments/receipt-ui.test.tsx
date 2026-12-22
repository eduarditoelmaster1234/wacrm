import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';

import { PaymentsSettings } from '@/components/settings/payments-settings';

import { ReceiptAlerts } from './receipt-alerts';
import { ReceiptCard } from './receipt-card';
import {
  canRetryReceiptCapi,
  formatConfidenceScore,
  formatReceiptAmount,
  getReceiptCapiState,
  isApprovableReceipt,
  parseReceiptStatusFilter,
} from './receipt-meta';
import type { ReceiptListRow } from './types';

const auth = vi.hoisted(() => ({
  profileLoading: false,
  canEditSettings: false,
  accountId: 'acc-1',
}));

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => auth,
}));

function render(node: React.ReactNode) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
}

function receipt(overrides: Partial<ReceiptListRow> = {}): ReceiptListRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    account_id: 'acc-1',
    conversation_id: '22222222-2222-4222-8222-222222222222',
    contact_id: '33333333-3333-4333-8333-333333333333',
    message_id: null,
    image_sha256: null,
    media_url: null,
    mime_type: 'image/jpeg',
    file_size_bytes: 100,
    status: 'pending_review',
    rejection_reason: 'manual_approval_required',
    processing_error: null,
    amount: '1500.5',
    currency: 'ARS',
    sender_name: 'Juan Pérez',
    sender_cuit: null,
    receiver_name: 'Casino Demo',
    receiver_alias_or_cbu: 'casino.demo',
    operation_id: 'OP-12345',
    wallet_or_bank: 'Mercado Pago',
    receipt_datetime: '2026-12-20T18:30:00.000Z',
    is_receipt: true,
    visual_tampering_flags: [],
    confidence_score: 0.92,
    duplicate_of_receipt_id: null,
    capi_event_id: null,
    capi_sent: false,
    capi_sent_at: null,
    capi_last_error: null,
    capi_permanent_error: false,
    waba_id: null,
    reviewed_by: null,
    reviewed_at: null,
    created_at: '2026-12-20T19:00:00.000Z',
    updated_at: '2026-12-20T19:00:00.000Z',
    ...overrides,
  };
}

describe('receipt-meta helpers', () => {
  it('normalizes filters and derives status/CAPI state', () => {
    expect(parseReceiptStatusFilter('approved')).toBe('approved');
    expect(parseReceiptStatusFilter('unknown')).toBe('all');
    expect(isApprovableReceipt('pending_review')).toBe(true);
    expect(isApprovableReceipt('approved')).toBe(false);
    expect(
      canRetryReceiptCapi({
        status: 'approved',
        capi_sent: false,
        capi_event_id: 'wacrm:receipt:1',
      })
    ).toBe(true);
    expect(
      canRetryReceiptCapi({
        status: 'approved',
        capi_sent: true,
        capi_event_id: 'wacrm:receipt:1',
      })
    ).toBe(false);
    expect(
      getReceiptCapiState({
        status: 'approved',
        capi_sent: false,
        capi_sent_at: null,
        capi_last_error: null,
        capi_permanent_error: false,
      })
    ).toBe('pending');
    expect(
      getReceiptCapiState({
        status: 'approved',
        capi_sent: false,
        capi_sent_at: null,
        capi_last_error: 'timeout',
        capi_permanent_error: false,
      })
    ).toBe('error');
    expect(
      getReceiptCapiState({
        status: 'approved',
        capi_sent: true,
        capi_sent_at: '2026-12-20T19:00:00.000Z',
        capi_last_error: null,
        capi_permanent_error: false,
      })
    ).toBe('sent');
  });

  it('formats amounts and confidence without inventing missing data', () => {
    expect(formatReceiptAmount('1500.5', 'ARS', 'en-US')).toContain('1,500.50');
    expect(formatReceiptAmount(null, 'ARS', 'en-US')).toBeNull();
    expect(formatConfidenceScore(0.92, 'en-US')).toBe('92%');
    expect(formatConfidenceScore(null, 'en-US')).toBeNull();
  });
});

describe('ReceiptCard', () => {
  it('renders real receipt fields and review actions for agents', () => {
    const html = render(
      <ReceiptCard
        receipt={receipt()}
        canReview
        busy={false}
        onApprove={() => {}}
        onEditAmount={() => {}}
        onReject={() => {}}
        onRetry={() => {}}
      />
    );

    expect(html).toContain('Juan Pérez');
    expect(html).toContain('Mercado Pago');
    expect(html).toContain('Casino Demo');
    expect(html).toContain('OP-12345');
    expect(html).toContain('casino.demo');
    expect(html).toContain('92%');
    expect(html).toContain('Pending');
    expect(html).toContain('Approve');
    expect(html).toContain('Edit amount');
    expect(html).toContain('Reject');
    expect(html).toContain('Meta CAPI');
  });

  it('hides review actions for read-only viewers', () => {
    const html = render(
      <ReceiptCard
        receipt={receipt()}
        canReview={false}
        busy={false}
        onApprove={() => {}}
        onEditAmount={() => {}}
        onReject={() => {}}
        onRetry={() => {}}
      />
    );

    expect(html).not.toContain('>Approve<');
    expect(html).not.toContain('>Reject<');
    expect(html).not.toContain('Edit amount');
  });

  it('offers a CAPI retry for approved unsent receipts', () => {
    const html = render(
      <ReceiptCard
        receipt={receipt({
          status: 'approved',
          rejection_reason: null,
          capi_sent: false,
          capi_event_id: 'wacrm:receipt:1',
        })}
        canReview
        busy={false}
        onApprove={() => {}}
        onEditAmount={() => {}}
        onReject={() => {}}
        onRetry={() => {}}
      />
    );

    expect(html).toContain('Retry CAPI');
    expect(html).not.toContain('Edit amount');
  });
});

describe('ReceiptAlerts', () => {
  it('surfaces tampering flags, rejection reasons and processing errors', () => {
    const html = render(
      <ReceiptAlerts
        receipt={{
          status: 'suspect_fake',
          rejection_reason: 'visual_tampering',
          processing_error: 'timeout',
          visual_tampering_flags: [
            'editing_artifacts',
            'contradictory_information',
          ],
          duplicate_of_receipt_id: null,
        }}
      />
    );

    expect(html).toContain('Visual signs of manipulation were detected.');
    expect(html).toContain('Editing artifacts');
    expect(html).toContain('Contradictory information');
    expect(html).toContain('The receipt analysis service timed out.');
  });
});

describe('Permissions', () => {
  it('shows a restricted message instead of the config form for non-admins', () => {
    auth.profileLoading = false;
    auth.canEditSettings = false;
    const html = render(<PaymentsSettings />);

    expect(html).toContain('Restricted access');
    expect(html).toContain(
      'Only account administrators and owners can view and change the Meta CAPI and receipt settings.'
    );
    expect(html).not.toContain('Receipt reader');
  });

  it('keeps approval/security and AI configuration out of Meta Pixel & CAPI', () => {
    auth.profileLoading = false;
    auth.canEditSettings = true;
    const html = render(<PaymentsSettings />);

    expect(html).toContain('Meta Pixel &amp; CAPI');
    expect(html).not.toContain('Approval &amp; security');
    expect(html).not.toMatch(/artificial intelligence|api key|anthropic|claude|approval mode/i);
  });
});
