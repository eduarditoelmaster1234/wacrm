'use client';

import { useTranslations } from 'next-intl';

import { RadioGroup } from '@/components/ui/radio-group';
import { RadioOptionCard } from '@/components/ui/radio-option-card';
import type { ConfigAiProvider } from '@/lib/payments/types';
import { RECEIPT_AI_PROVIDERS } from '@/lib/payments-ui/receipt-ai-meta';

export function ProviderSelectorCard({
  value,
  onChange,
  disabled,
}: {
  value: ConfigAiProvider | null;
  onChange: (provider: ConfigAiProvider) => void;
  disabled: boolean;
}) {
  const t = useTranslations('Agents.providerCard');

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-foreground text-sm font-medium">{t('title')}</h3>
        <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
          {t('description')}
        </p>
      </div>
      <RadioGroup
        value={value ?? ''}
        onValueChange={(next) => onChange(next as ConfigAiProvider)}
        disabled={disabled}
        aria-label={t('groupLabel')}
        name="ai_provider"
        className="grid gap-2 sm:grid-cols-3"
      >
        {RECEIPT_AI_PROVIDERS.map((provider) => (
          <RadioOptionCard
            key={provider}
            value={provider}
            selected={value === provider}
            title={t(`options.${provider}.name`)}
            description={t(`options.${provider}.description`)}
            disabled={disabled}
          />
        ))}
      </RadioGroup>
    </div>
  );
}
