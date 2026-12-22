import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';

import {
  getReceiptReaderUsage,
  isReceiptReaderReady,
} from '@/lib/payments-ui/receipt-reader';

import { AnthropicApiKeyCard } from './anthropic-api-key-card';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    accountId: 'acc-1',
    canEditSettings: false,
    profileLoading: false,
  }),
}));

function render(node: React.ReactNode) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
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

  it('requires Meta credentials and an Anthropic key to enable processing', () => {
    expect(
      isReceiptReaderReady({
        dataset_id: '123',
        hasAccessToken: true,
        hasAiApiKey: true,
      })
    ).toBe(true);
    expect(
      isReceiptReaderReady({
        dataset_id: '123',
        hasAccessToken: true,
        hasAiApiKey: false,
      })
    ).toBe(false);
    expect(
      isReceiptReaderReady({
        dataset_id: null,
        hasAccessToken: true,
        hasAiApiKey: true,
      })
    ).toBe(false);
  });
});

describe('AnthropicApiKeyCard', () => {
  it('shows the configured state without rendering or accepting a stored plaintext key', () => {
    const html = render(
      <AnthropicApiKeyCard
        hasStoredKey
        apiKeyInput=""
        clearPending={false}
        disabled={false}
        onApiKeyChange={() => {}}
        onConfirmClear={() => {}}
        onUndoClear={() => {}}
      />
    );

    expect(html).toContain('Artificial intelligence for receipts');
    expect(html).toContain('Claude Haiku 5.5');
    expect(html).toContain('API key configured');
    expect(html).toContain('type="password"');
    expect(html).toContain('value=""');
    expect(html).toContain('Delete API key');
    expect(html).not.toContain('sk-ant');
  });

  it('shows an unconfigured state and supports replacing or clearing the key', () => {
    const empty = render(
      <AnthropicApiKeyCard
        hasStoredKey={false}
        apiKeyInput=""
        clearPending={false}
        disabled={false}
        onApiKeyChange={() => {}}
        onConfirmClear={() => {}}
        onUndoClear={() => {}}
      />
    );
    expect(empty).toContain('API key not configured');
    expect(empty).not.toContain('Delete API key');

    const replacing = render(
      <AnthropicApiKeyCard
        hasStoredKey
        apiKeyInput="sk-ant-new"
        clearPending={false}
        disabled={false}
        onApiKeyChange={() => {}}
        onConfirmClear={() => {}}
        onUndoClear={() => {}}
      />
    );
    expect(replacing).toContain('The API key will be replaced when you save.');

    const clearing = render(
      <AnthropicApiKeyCard
        hasStoredKey
        apiKeyInput=""
        clearPending
        disabled={false}
        onApiKeyChange={() => {}}
        onConfirmClear={() => {}}
        onUndoClear={() => {}}
      />
    );
    expect(clearing).toContain(
      'The API key will be deleted when you save and automatic processing will pause.'
    );
    expect(clearing).toContain('Undo');
    expect(clearing).toContain('API key configured');
  });
});
