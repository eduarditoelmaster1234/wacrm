'use client';

import { CheckCircle2, CircleDashed, PauseCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { CapiConfig } from '@/components/payments/types';
import { getReceiptAiReaderStatus } from '@/lib/payments-ui/receipt-ai-meta';

export function ReaderStatusBadge({
  config,
  className,
}: {
  config: Pick<
    CapiConfig,
    'configured' | 'enabled' | 'ai_provider' | 'hasAiApiKey'
  >;
  className?: string;
}) {
  const t = useTranslations('Agents.status');
  const status = getReceiptAiReaderStatus(config);

  const meta =
    status === 'active'
      ? { variant: 'success' as const, icon: CheckCircle2, label: t('active') }
      : status === 'paused'
        ? { variant: 'warning' as const, icon: PauseCircle, label: t('paused') }
        : {
            variant: 'secondary' as const,
            icon: CircleDashed,
            label: t('unconfigured'),
          };
  const Icon = meta.icon;

  return (
    <Badge variant={meta.variant} className={cn('gap-1 px-2', className)}>
      <Icon aria-hidden />
      {meta.label}
    </Badge>
  );
}
