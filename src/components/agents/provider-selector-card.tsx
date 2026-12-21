'use client';

import { useTranslations } from 'next-intl';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { RadioGroup } from '@/components/ui/radio-group';
import { RadioOptionCard } from '@/components/ui/radio-option-card';
import type { ConfigAiProvider } from '@/lib/payments/types';
import { RECEIPT_AI_PROVIDERS } from '@/lib/payments-ui/receipt-ai-meta';

export function ProviderSelectorCard({
  value,
  onChange,
  disabled,
}: {
  value: ConfigAiProvider;
  onChange: (provider: ConfigAiProvider) => void;
  disabled: boolean;
}) {
  const t = useTranslations('Agents.providerCard');

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <RadioGroup
          value={value}
          onValueChange={(next) => onChange(next as ConfigAiProvider)}
          disabled={disabled}
          aria-label={t('groupLabel')}
          name="ai_provider"
          className="gap-2"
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
      </CardContent>
    </Card>
  );
}
