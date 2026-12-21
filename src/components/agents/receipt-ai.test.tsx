import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';

import {
  buildReceiptAiConfigPayload,
  getReceiptAiReaderStatus,
  resolveModelOnProviderChange,
  validateReceiptAiDraft,
} from '@/lib/payments-ui/receipt-ai-meta';

import { ApiKeyCard } from './api-key-card';
import { ModelConfigCard } from './model-config-card';
import { ProviderSelectorCard } from './provider-selector-card';
import { ReceiptAiConfigView } from './receipt-ai-config-view';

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

describe('receipt AI metadata helpers', () => {
  it('suggests provider defaults without overwriting a custom model', () => {
    expect(resolveModelOnProviderChange('', 'gemini')).toBe('gemini-3.8-flash');
    expect(resolveModelOnProviderChange('gemini-3.8-flash', 'anthropic')).toBe(
      'claude-haiku-5-5'
    );
    expect(resolveModelOnProviderChange('my-custom-model', 'openai')).toBe(
      'my-custom-model'
    );
    expect(resolveModelOnProviderChange('', 'platform_default')).toBe('');
  });

  it('derives the saved reader status from real config fields', () => {
    expect(
      getReceiptAiReaderStatus({
        configured: false,
        enabled: false,
        ai_provider: 'platform_default',
        hasAiApiKey: false,
      })
    ).toBe('unconfigured');
    expect(
      getReceiptAiReaderStatus({
        configured: true,
        enabled: true,
        ai_provider: 'platform_default',
        hasAiApiKey: false,
      })
    ).toBe('active');
    expect(
      getReceiptAiReaderStatus({
        configured: true,
        enabled: true,
        ai_provider: 'platform_default',
        hasAiApiKey: true,
      })
    ).toBe('unconfigured');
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
      aiModel: 'gemini-3.8-flash',
      apiKeyInput: '',
      clearAiApiKey: false,
    };
    expect(
      validateReceiptAiDraft(
        { ...base, aiProvider: 'platform_default' },
        { ai_provider: 'platform_default', hasAiApiKey: false }
      )
    ).toBeNull();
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
        { ...base, aiProvider: 'platform_default' },
        { ai_provider: 'platform_default', hasAiApiKey: true }
      )
    ).toBe('storedKeyMustBeRemovedForPlatform');
    expect(
      validateReceiptAiDraft(
        {
          ...base,
          aiProvider: 'platform_default',
          clearAiApiKey: true,
        },
        { ai_provider: 'platform_default', hasAiApiKey: true }
      )
    ).toBeNull();
  });

  it('builds minimal payloads and never mixes set and clear instructions', () => {
    const base = {
      enabled: true,
      aiProvider: 'gemini' as const,
      aiModel: ' gemini-3.8-flash ',
      apiKeyInput: '',
      clearAiApiKey: false,
    };
    expect(buildReceiptAiConfigPayload(base)).toEqual({
      enabled: true,
      ai_provider: 'gemini',
      ai_model: 'gemini-3.8-flash',
    });
    expect(
      buildReceiptAiConfigPayload({ ...base, apiKeyInput: ' sk-new ' })
    ).toEqual({
      enabled: true,
      ai_provider: 'gemini',
      ai_model: 'gemini-3.8-flash',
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
      ai_model: 'gemini-3.8-flash',
      ai_api_key: 'sk-new',
    });
    expect(
      buildReceiptAiConfigPayload({
        ...base,
        clearAiApiKey: true,
      })
    ).toEqual({
      enabled: true,
      ai_provider: 'gemini',
      ai_model: 'gemini-3.8-flash',
      clear_ai_api_key: true,
    });
    expect(
      buildReceiptAiConfigPayload({
        ...base,
        aiProvider: 'platform_default',
        aiModel: '',
        apiKeyInput: 'sk-ignored',
      })
    ).toEqual({
      enabled: true,
      ai_provider: 'platform_default',
      ai_model: null,
    });
  });
});

describe('receipt AI page components', () => {
  it('renders the four real providers with the selected one checked', () => {
    const html = render(
      <ProviderSelectorCard
        value="gemini"
        onChange={() => {}}
        disabled={false}
      />
    );

    expect(html).toContain('WACRM Platform');
    expect(html).toContain('Google Gemini');
    expect(html).toContain('Anthropic Claude');
    expect(html).toContain('OpenAI');
    expect(html).toContain('Consumes the quota included in your plan.');
    expect(html).toContain('aria-checked="true"');
  });

  it('shows the selected provider and default model suggestion', () => {
    const html = render(
      <ModelConfigCard
        provider="anthropic"
        model=""
        onChange={() => {}}
        disabled={false}
      />
    );

    expect(html).toContain('Anthropic Claude');
    expect(html).toContain(
      'Default:'
    );
    expect(html).toContain('claude-haiku-5-5');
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

  it('hides BYOK inputs under platform_default but keeps explicit deletion', () => {
    const html = render(
      <ApiKeyCard
        provider="platform_default"
        savedProvider="platform_default"
        hasStoredKey
        apiKeyInput=""
        clearPending={false}
        onApiKeyChange={() => {}}
        onConfirmClear={() => {}}
        onUndoClear={() => {}}
        disabled={false}
      />
    );

    expect(html).toContain('uses the credentials configured by the platform');
    expect(html).toContain('not deleted automatically');
    expect(html).toContain('Delete API key');
    expect(html).not.toContain('id="reader-ai-api-key"');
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
