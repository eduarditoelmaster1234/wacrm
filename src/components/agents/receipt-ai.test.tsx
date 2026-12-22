import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';
import esMessages from '../../../messages/es.json';

import {
  RECEIPT_AI_MODELS,
  RECEIPT_AI_PROVIDERS,
  buildReceiptAiConfigPayload,
  getReceiptAiReaderStatus,
  validateReceiptAiDraft,
} from '@/lib/payments-ui/receipt-ai-meta';
import { recommendedReceiptAiModel } from '@/lib/payments/receipt-ai-models';
import type { CapiConfig } from '@/components/payments/types';

import { ApiKeyCard } from './api-key-card';
import { ModelConfigCard } from './model-config-card';
import { ProviderSelectorCard } from './provider-selector-card';
import { ReaderStatusCard } from './reader-status-card';
import { ReceiptAiConfigView } from './receipt-ai-config-view';

const auth = vi.hoisted(() => ({
  profileLoading: false,
  canEditSettings: false,
  accountId: 'acc-1',
}));

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => auth,
}));

function render(
  node: React.ReactNode,
  locale: 'en' | 'es' = 'en',
  catalogue: typeof messages = messages
) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={catalogue}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>
  );
}

describe('receipt AI metadata helpers', () => {
  it('shares the centralized recommended model per provider', () => {
    expect(RECEIPT_AI_PROVIDERS).toEqual(['gemini', 'anthropic', 'openai']);
    expect(RECEIPT_AI_MODELS.gemini.id).toBe('gemini-helium');
    expect(RECEIPT_AI_MODELS.anthropic.id).toBe('claude-haiku-5-5');
    expect(RECEIPT_AI_MODELS.openai.id).toBe('gpt-6-luna');
    expect(recommendedReceiptAiModel('gemini')).toBe('gemini-helium');
    expect(recommendedReceiptAiModel('anthropic')).toBe('claude-haiku-5-5');
    expect(recommendedReceiptAiModel('openai')).toBe('gpt-6-luna');
  });

  it('derives the saved reader status from real config fields', () => {
    expect(
      getReceiptAiReaderStatus({
        configured: false,
        enabled: false,
        ai_provider: null,
        hasAiApiKey: false,
      })
    ).toBe('unconfigured');
    expect(
      getReceiptAiReaderStatus({
        configured: true,
        enabled: true,
        ai_provider: null,
        hasAiApiKey: false,
      })
    ).toBe('unconfigured');
    expect(
      getReceiptAiReaderStatus({
        configured: true,
        enabled: true,
        ai_provider: null,
        hasAiApiKey: true,
      })
    ).toBe('unconfigured');
    expect(
      getReceiptAiReaderStatus({
        configured: true,
        enabled: true,
        ai_provider: 'gemini',
        hasAiApiKey: false,
      })
    ).toBe('unconfigured');
    expect(
      getReceiptAiReaderStatus({
        configured: true,
        enabled: true,
        ai_provider: 'gemini',
        hasAiApiKey: true,
      })
    ).toBe('active');
    expect(
      getReceiptAiReaderStatus({
        configured: true,
        enabled: false,
        ai_provider: 'gemini',
        hasAiApiKey: true,
      })
    ).toBe('paused');
  });

  it('validates provider/API-key combinations before saving', () => {
    const base = {
      enabled: true,
      aiProvider: 'gemini' as const,
      apiKeyInput: '',
      clearAiApiKey: false,
    };
    expect(
      validateReceiptAiDraft(
        { ...base, aiProvider: null },
        { ai_provider: null, hasAiApiKey: false }
      )
    ).toBe('providerRequired');
    expect(
      validateReceiptAiDraft(base, {
        ai_provider: 'gemini',
        hasAiApiKey: false,
      })
    ).toBe('apiKeyRequired');
    expect(
      validateReceiptAiDraft(
        { ...base, apiKeyInput: 'sk-new' },
        { ai_provider: 'gemini', hasAiApiKey: false }
      )
    ).toBeNull();
    expect(
      validateReceiptAiDraft(
        { ...base, aiProvider: 'openai' },
        { ai_provider: 'gemini', hasAiApiKey: true }
      )
    ).toBe('apiKeyRequiredForProviderChange');
    expect(
      validateReceiptAiDraft(
        { ...base, clearAiApiKey: true },
        { ai_provider: 'gemini', hasAiApiKey: true }
      )
    ).toBeNull();
  });

  it('builds minimal payloads without a client-chosen model and pauses when clearing the key', () => {
    const base = {
      enabled: true,
      aiProvider: 'gemini' as const,
      apiKeyInput: '',
      clearAiApiKey: false,
    };
    expect(buildReceiptAiConfigPayload(base)).toEqual({
      enabled: true,
      ai_provider: 'gemini',
    });
    expect(
      buildReceiptAiConfigPayload({ ...base, apiKeyInput: ' sk-new ' })
    ).toEqual({
      enabled: true,
      ai_provider: 'gemini',
      ai_api_key: 'sk-new',
    });
    expect(
      buildReceiptAiConfigPayload({
        ...base,
        apiKeyInput: 'sk-new',
        clearAiApiKey: true,
      })
    ).toEqual({
      enabled: true,
      ai_provider: 'gemini',
      ai_api_key: 'sk-new',
    });
    expect(
      buildReceiptAiConfigPayload({
        ...base,
        clearAiApiKey: true,
      })
    ).toEqual({
      enabled: false,
      ai_provider: 'gemini',
      clear_ai_api_key: true,
    });
    expect(buildReceiptAiConfigPayload(base)).not.toHaveProperty('ai_model');
  });
});

describe('receipt AI page components', () => {
  it('renders only the three real BYOK providers with the selected one checked', () => {
    const html = render(
      <ProviderSelectorCard
        value="gemini"
        onChange={() => {}}
        disabled={false}
      />
    );

    expect(html).toContain('Google Gemini');
    expect(html).toContain('Anthropic Claude');
    expect(html).toContain('OpenAI');
    expect(html).toContain('aria-checked="true"');
    expect(html).not.toContain('WACRM Platform');
    expect(html).not.toContain('platform model');
    expect(html).not.toContain('Modelo de la plataforma');
  });

  it('shows the recommended model as read-only information', () => {
    const html = render(<ModelConfigCard provider="anthropic" />);

    expect(html).toContain('Selected model');
    expect(html).not.toContain('Recommended model');
    expect(html).toContain('Anthropic Claude');
    expect(html).toContain('Claude Haiku 5.5');
    expect(html).toContain(
      'Fast, precise extraction built for high-volume receipt processing.'
    );
    expect(html).not.toContain('<input');
    expect(html).not.toContain('name="ai_model"');
    expect(html).not.toContain('Suggestions');
    expect(html).not.toContain('claude-haiku-5-5');
  });

  it('never renders a stored API key value and distinguishes configured state', () => {
    const html = render(
      <ApiKeyCard
        provider="gemini"
        savedProvider="gemini"
        hasStoredKey
        apiKeyInput=""
        clearPending={false}
        onApiKeyChange={() => {}}
        onConfirmClear={() => {}}
        onUndoClear={() => {}}
        disabled={false}
      />
    );

    expect(html).toContain('API key configured');
    expect(html).toContain('type="password"');
    expect(html).toContain('value=""');
    expect(html).toContain('Delete API key');
    expect(html).not.toContain('sk-');
  });

  it('warns when the stored key belongs to another provider and supports deletion', () => {
    const html = render(
      <ApiKeyCard
        provider="openai"
        savedProvider="gemini"
        hasStoredKey
        apiKeyInput=""
        clearPending={false}
        onApiKeyChange={() => {}}
        onConfirmClear={() => {}}
        onUndoClear={() => {}}
        disabled={false}
      />
    );

    expect(html).toContain('You changed provider');
    expect(html).toContain('Delete API key');
  });

  it('shows monthly usage against 5,000 with local number formatting', () => {
    const config: CapiConfig = {
      configured: true,
      enabled: true,
      dataset_id: '1234567890',
      test_event_code: null,
      default_currency: 'ARS',
      approval_mode: 'manual',
      allowed_aliases: [],
      max_receipt_age_hours: 24,
      min_confidence_score: 0.75,
      ai_provider: 'gemini',
      ai_model: 'gemini-helium',
      plan_tier: 'free',
      monthly_receipt_limit: 5000,
      receipts_used_this_month: 0,
      quota_reset_at: null,
      hasAccessToken: true,
      hasAiApiKey: true,
      created_at: null,
      updated_at: null,
    };

    const html = render(
      <ReaderStatusCard
        config={config}
        enabled
        saving={false}
        onEnabledChange={() => {}}
      />,
      'es',
      esMessages as unknown as typeof messages
    );

    expect(html).toContain('0 de 5.000 comprobantes procesados');
    expect(html).toContain('aria-valuemax="5000"');
  });

  it('shows restricted access without the configuration form for non-admins', () => {
    auth.profileLoading = false;
    auth.canEditSettings = false;
    const html = render(<ReceiptAiConfigView />);

    expect(html).toContain('Receipt reader with AI');
    expect(html).toContain('Restricted access');
    expect(html).toContain('View receipts');
    expect(html).not.toContain('Reader status');
    expect(html).not.toContain('Playground');
  });
});
