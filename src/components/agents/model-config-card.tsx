'use client';

import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import type { ConfigAiProvider } from '@/lib/payments/types';
import { RECEIPT_AI_MODELS } from '@/lib/payments-ui/receipt-ai-meta';

export function ModelConfigCard({
  provider,
}: {
  provider: ConfigAiProvider;
}) {
  const t = useTranslations('Agents.modelCard');
  const tProvider = useTranslations('Agents.providerCard');
  const model = RECEIPT_AI_MODELS[provider];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-foreground text-sm font-medium">{t('title')}</h3>
        <Badge variant="outline">{tProvider(`options.${provider}.name`)}</Badge>
      </div>
      <p className="text-muted-foreground -mt-1 text-xs leading-relaxed">
        {t('description')}
      </p>

      <div className="border-border/70 bg-background/25 rounded-lg border px-3 py-2.5">
        <p className="text-muted-foreground text-[11px] font-medium">
          {t('recommendedLabel')}
        </p>
        <p className="text-foreground mt-0.5 text-sm font-medium">
          {model.displayName}
        </p>
        <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
          {t(`descriptions.${provider}`)}
        </p>
      </div>
    </div>
  );
}
