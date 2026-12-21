'use client';

import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/**
 * Modular slot reserved for Meta Embedded Signup.
 *
 * Kept separate from the manual credentials area so the official
 * Embedded Signup flow can be mounted inside this container later
 * without restructuring the Meta connection card. Until then it only
 * explains what is coming; it never fakes a connection or renders a
 * non-functional action.
 */
export function MetaEmbeddedSignupSlot({ className }: { className?: string }) {
  const t = useTranslations('Settings.payments.card3');

  return (
    <div
      data-slot="meta-embedded-signup-slot"
      className={cn(
        'border-border bg-card-2/30 rounded-xl border border-dashed p-4',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-foreground text-sm font-medium">
          {t('embeddedTitle')}
        </h3>
        <Badge variant="outline" className="text-muted-foreground">
          {t('embeddedBadge')}
        </Badge>
      </div>
      <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">
        {t('embeddedDescription')}
      </p>
      <div className="border-border/60 bg-background/25 mt-3 rounded-lg border px-3 py-2">
        <p className="text-foreground/85 text-xs font-medium">
          {t('signupFutureTitle')}
        </p>
        <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
          {t('signupFutureDescription')}
        </p>
      </div>
    </div>
  );
}
