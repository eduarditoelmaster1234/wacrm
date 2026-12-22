import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';

import {
  getReceiptReaderUsage,
  isReceiptReaderReady,
} from '@/lib/payments-ui/receipt-reader';

import { ReceiptApprovalSecurityCard } from './receipt-approval-security-card';
import { ReceiptReaderPanel } from './receipt-reader-panel';
import type { CapiConfig } from './types';

function render(node: React.ReactNode) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
}

function config(overrides: Partial<CapiConfig> = {}): CapiConfig {
  return {
    configured: true,
    enabled: false,
    dataset_id: null,
    test_event_code: null,
    default_currency: 'ARS',
    approval_mode: 'manual',
    allowed_aliases: [],
    max_receipt_age_hours: 24,
    min_confidence_score: 0.75,
    plan_tier: 'free',
    monthly_receipt_limit: 5000,
    receipts_used_this_month: 0,
    quota_reset_at: null,
    hasAccessToken: false,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe('receipt reader helpers', () => {
  it('computes usage and states from backend values only', () => {
    expect(
      getReceiptReaderUsage({
        receipts_used_this_month: 125,
        monthly_receipt_limit: 5000,
      })
    ).toEqual({
      used: 125,
      limit: 5000,
      percent: 3,
      remaining: 4875,
      state: 'normal',
    });

    expect(
      getReceiptReaderUsage({
        receipts_used_this_month: 4000,
        monthly_receipt_limit: 5000,
      })
    ).toMatchObject({ percent: 80, state: 'near_limit' });

    expect(
      getReceiptReaderUsage({
        receipts_used_this_month: 5000,
        monthly_receipt_limit: 5000,
      })
    ).toMatchObject({ percent: 100, remaining: 0, state: 'limit_reached' });

    expect(
      getReceiptReaderUsage({
        receipts_used_this_month: 5200,
        monthly_receipt_limit: 5000,
      })
    ).toMatchObject({ percent: 100, remaining: 0, state: 'limit_reached' });
  });

  it('requires only Meta credentials to enable processing', () => {
    expect(
      isReceiptReaderReady({
        dataset_id: '123',
        hasAccessToken: true,
      })
    ).toBe(true);
    expect(
      isReceiptReaderReady({
        dataset_id: '123',
        hasAccessToken: false,
      })
    ).toBe(false);
    expect(
      isReceiptReaderReady({
        dataset_id: null,
        hasAccessToken: true,
      })
    ).toBe(false);
  });
});

describe('receipt configuration blocks', () => {
  it('shows a Meta-only missing-credentials notice without AI references', () => {
    const html = render(
      <ReceiptReaderPanel
        config={config()}
        saving={false}
        onToggle={async () => ({ ok: true, config: config() })}
      />
    );

    expect(html).toContain(
      'To enable automatic processing, configure Meta Pixel &amp; CAPI first.'
    );
    expect(html).toContain('href="/meta-capi"');
    expect(html).toContain('0 / 5,000 receipts');
    expect(html).not.toMatch(/anthropic|api key|inteligencia artificial/i);
  });

  it('renders approval and security with its own save controls', () => {
    const html = render(
      <ReceiptApprovalSecurityCard
        config={config({
          enabled: true,
          dataset_id: '1234567890',
          hasAccessToken: true,
          approval_mode: 'auto',
          default_currency: 'ARS',
          allowed_aliases: ['casino.demo'],
        })}
        saving={false}
        onSave={async () => ({ ok: true, config: config() })}
      />
    );

    expect(html).toContain('Approval &amp; security');
    expect(html).toContain('Manual approval');
    expect(html).toContain('Automatic approval');
    expect(html).toContain('Default currency');
    expect(html).toContain('Allowed aliases, CBU or CVU');
    expect(html).toContain(
      'Receipts whose receiver alias does not match this list will be sent for review.'
    );
    expect(html).toContain('Save changes');
    expect(html).toContain('casino.demo');
    expect(html).not.toMatch(/anthropic|api key|inteligencia artificial/i);
  });
});
