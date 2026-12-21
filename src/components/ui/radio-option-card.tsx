'use client';

import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

import { RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';

/**
 * Full-width radio option row used for provider and approval-mode
 * pickers. Wraps Base UI's RadioGroupItem in a native label so the
 * whole card is clickable while keeping a visible radio button and an
 * accessible name.
 */
export function RadioOptionCard({
  value,
  selected,
  title,
  description,
  disabled,
  trailing,
}: {
  value: string;
  selected: boolean;
  title: string;
  description: string;
  disabled?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex w-full cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors',
        selected
          ? 'border-primary/55 bg-primary-soft'
          : 'border-border bg-background/25 hover:border-primary/30 hover:bg-card-2/40',
        disabled && 'cursor-not-allowed opacity-60'
      )}
    >
      <RadioGroupItem
        value={value}
        disabled={disabled}
        aria-label={title}
        className="mt-0.5"
      />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-foreground text-sm font-medium">{title}</span>
          {trailing}
        </span>
        <span className="text-muted-foreground mt-0.5 block text-xs leading-relaxed">
          {description}
        </span>
      </span>
      {selected ? (
        <Check
          aria-hidden
          className="text-primary mt-0.5 size-4 shrink-0"
        />
      ) : null}
    </label>
  );
}
