'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  CircleDashed,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function AnthropicApiKeyCard({
  hasStoredKey,
  apiKeyInput,
  clearPending,
  disabled,
  onApiKeyChange,
  onConfirmClear,
  onUndoClear,
}: {
  hasStoredKey: boolean;
  apiKeyInput: string;
  clearPending: boolean;
  disabled: boolean;
  onApiKeyChange: (value: string) => void;
  onConfirmClear: () => void;
  onUndoClear: () => void;
}) {
  const t = useTranslations('Settings.payments.ai');
  const [showKey, setShowKey] = useState(false);
  const newKeyPresent = apiKeyInput.trim().length > 0;
  // The badge reflects what is persisted; clearing is only applied on save.
  const configured = hasStoredKey;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <Sparkles aria-hidden className="text-primary size-4 shrink-0" />
              {t('title')}
            </CardTitle>
            <CardDescription className="mt-1">
              {t('description')}
            </CardDescription>
          </div>
          <Badge
            variant={configured ? 'success' : 'secondary'}
            className="gap-1 px-2"
          >
            {configured ? (
              <CheckCircle2 aria-hidden />
            ) : (
              <CircleDashed aria-hidden />
            )}
            {configured ? t('configured') : t('notConfigured')}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {clearPending ? (
          <div className="border-status-warning/30 bg-status-warning/10 text-status-warning flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
            <span>{t('willClear')}</span>
            <button
              type="button"
              onClick={onUndoClear}
              disabled={disabled}
              className="hover:bg-status-warning/15 focus-visible:ring-status-warning inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
            >
              <RotateCcw aria-hidden className="size-3" />
              {t('undoRemove')}
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="anthropic-api-key">{t('inputLabel')}</Label>
              <div className="relative">
                <Input
                  id="anthropic-api-key"
                  name="ai_api_key"
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => onApiKeyChange(e.target.value)}
                  placeholder={
                    hasStoredKey ? t('replacePlaceholder') : t('placeholder')
                  }
                  autoComplete="new-password"
                  spellCheck={false}
                  maxLength={4096}
                  disabled={disabled}
                  className="pr-10"
                  aria-describedby="anthropic-api-key-hint"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? t('hideKey') : t('showKey')}
                  aria-pressed={showKey}
                  disabled={disabled}
                  className="text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-primary/25 absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors focus-visible:ring-3 focus-visible:outline-none disabled:opacity-60"
                >
                  {showKey ? (
                    <EyeOff aria-hidden className="size-4" />
                  ) : (
                    <Eye aria-hidden className="size-4" />
                  )}
                </button>
              </div>
              <p
                id="anthropic-api-key-hint"
                className="text-muted-foreground text-xs leading-relaxed"
              >
                {hasStoredKey ? t('storedHint') : t('hint')}
              </p>
            </div>

            {hasStoredKey && newKeyPresent ? (
              <p className="text-status-warning text-xs">
                {t('willReplace')}
              </p>
            ) : null}

            {hasStoredKey ? (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onConfirmClear}
                  disabled={disabled || newKeyPresent}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 aria-hidden className="size-3.5" />
                  {t('remove')}
                </Button>
              </div>
            ) : null}
          </>
        )}

        <p className="text-muted-foreground flex items-start gap-2 text-xs leading-relaxed">
          <KeyRound aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>{t('encryptionNote')}</span>
        </p>
      </CardContent>
    </Card>
  );
}
