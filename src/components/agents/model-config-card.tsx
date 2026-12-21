'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import type { ConfigAiProvider } from '@/lib/payments/types';
import {
  RECEIPT_AI_DEFAULT_MODELS,
  isCustomAiModel,
  isExplicitAiProvider,
  suggestedModelsForProvider,
} from '@/lib/payments-ui/receipt-ai-meta';

export function ModelConfigCard({
  provider,
  model,
  onChange,
  disabled,
}: {
  provider: ConfigAiProvider;
  model: string;
  onChange: (model: string) => void;
  disabled: boolean;
}) {
  const t = useTranslations('Agents.modelCard');
  const tProvider = useTranslations('Agents.providerCard');
  const explicit = isExplicitAiProvider(provider);
  const suggestions = suggestedModelsForProvider(provider);
  const custom = isCustomAiModel(model);
  const providerName = tProvider(`options.${provider}.name`);
  const placeholder = explicit
    ? t('placeholderDefault', {
        model: RECEIPT_AI_DEFAULT_MODELS[provider] ?? '',
      })
    : t('placeholderPlatform');

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t('providerLabel')}</span>
          <Badge variant="outline">{providerName}</Badge>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reader-ai-model">{t('modelLabel')}</Label>
          <Input
            id="reader-ai-model"
            name="ai_model"
            value={model}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            aria-describedby="reader-ai-model-hint"
          />
          <p
            id="reader-ai-model-hint"
            className="text-muted-foreground text-xs leading-relaxed"
          >
            {explicit ? t('hintDefault') : t('hintPlatform')}
          </p>
        </div>

        {suggestions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground text-[11px]">
              {t('suggestionsLabel')}:
            </span>
            {suggestions.map((suggestion) => {
              const active = model.trim() === suggestion;
              return (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => onChange(suggestion)}
                  aria-pressed={active}
                  disabled={disabled}
                  className={cn(
                    'focus-visible:ring-primary/25 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none disabled:opacity-60',
                    active
                      ? 'border-primary/40 bg-primary/12 text-primary'
                      : 'border-border bg-card/50 text-muted-foreground hover:border-primary/30 hover:text-foreground'
                  )}
                >
                  {active ? <Check aria-hidden className="size-3" /> : null}
                  {suggestion}
                </button>
              );
            })}
          </div>
        ) : null}

        {custom ? (
          <p className="text-primary text-xs">{t('customNotice')}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
