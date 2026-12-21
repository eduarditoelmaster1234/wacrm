'use client';

import { Badge } from '@/components/ui/badge';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';

/**
 * Modular slot reserved for Meta Embedded Signup.
 *
 * Kept outside the manual Pixel / Conversions API steps so the future
 * official authorization flow can be mounted here later without
 * mixing it with manual credentials or faking an OAuth connection.
 */
export function MetaEmbeddedSignupSlot({ className }: { className?: string }) {
  const t = useTranslations('Settings.payments.card3');

  return (
    <div
      data-slot="meta-embedded-signup-slot"
      className={cn(
        'border-border bg-card-2/20 flex flex-col gap-2 rounded-xl border border-dashed px-3.5 py-3',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-foreground flex items-center gap-2 text-sm font-medium">
          {t('embeddedTitle')}
        </h3>
        <Badge variant="outline" className="text-muted-foreground">
          {t('embeddedBadge')}
        </Badge>
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">
        {t('embeddedDescription')}
      </p>
      <p className="text-muted-foreground/90 text-[11px] leading-relaxed">
        {t('signupFutureDescription')}
      </p>
    </div>
  );
}
