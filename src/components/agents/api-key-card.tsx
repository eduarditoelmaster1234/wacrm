'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  CircleDashed,
  Eye,
  EyeOff,
  KeyRound,
  PencilLine,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ConfigAiProvider } from '@/lib/payments/types';
import { isExplicitAiProvider } from '@/lib/payments-ui/receipt-ai-meta';

type ApiKeyState = 'none' | 'configured' | 'replacing' | 'new' | 'deleting';

export function ApiKeyCard({
  provider,
  savedProvider,
  hasStoredKey,
  apiKeyInput,
  clearPending,
  onApiKeyChange,
  onConfirmClear,
  onUndoClear,
  disabled,
}: {
  provider: ConfigAiProvider;
  savedProvider: ConfigAiProvider;
  hasStoredKey: boolean;
  apiKeyInput: string;
  clearPending: boolean;
  onApiKeyChange: (value: string) => void;
  onConfirmClear: () => void;
  onUndoClear: () => void;
  disabled: boolean;
}) {
  const t = useTranslations('Agents.apiKeyCard');
  const tProvider = useTranslations('Agents.providerCard');
  const [showKey, setShowKey] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const platform = !isExplicitAiProvider(provider);
  const providerName = tProvider(`options.${provider}.name`);
  const newKeyPresent = apiKeyInput.trim().length > 0;
  const providerChanged = savedProvider !== provider;

  const state: ApiKeyState = clearPending
    ? 'deleting'
    : !platform && newKeyPresent
      ? hasStoredKey
        ? 'replacing'
        : 'new'
      : hasStoredKey
        ? 'configured'
        : 'none';

  const badge =
    state === 'configured'
      ? {
          variant: 'success' as const,
          icon: CheckCircle2,
          label: t('stateConfigured'),
        }
      : state === 'replacing'
        ? {
            variant: 'warning' as const,
            icon: PencilLine,
            label: t('stateReplacing'),
          }
        : state === 'new'
          ? {
              variant: 'info' as const,
              icon: KeyRound,
              label: t('stateNew'),
            }
          : state === 'deleting'
            ? {
                variant: 'warning' as const,
                icon: Trash2,
                label: t('stateDeleting'),
              }
            : {
                variant: 'secondary' as const,
                icon: CircleDashed,
                label: t('stateNone'),
              };
  const BadgeIcon = badge.icon;

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-foreground text-sm font-medium">
              {t('title')}
            </h3>
            <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
              {t('description')}
            </p>
          </div>
          <Badge variant={badge.variant} className="gap-1 px-2">
            <BadgeIcon aria-hidden />
            {badge.label}
          </Badge>
        </div>

        <div className="flex flex-col gap-3">
          {platform ? (
            <>
              <p className="border-border/70 bg-card-2/30 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed">
                <ShieldCheck
                  aria-hidden
                  className="text-brand-cyan mt-0.5 size-3.5 shrink-0"
                />
                <span>{t('platformNote')}</span>
              </p>

              {hasStoredKey ? (
                clearPending ? (
                  <div className="border-status-warning/30 bg-status-warning/10 text-status-warning flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
                    <span>{t('willDeleteOnSave')}</span>
                    <button
                      type="button"
                      onClick={onUndoClear}
                      disabled={disabled}
                      className="hover:bg-status-warning/15 focus-visible:ring-status-warning inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
                    >
                      <RotateCcw aria-hidden className="size-3" />
                      {t('undoDelete')}
                    </button>
                  </div>
                ) : (
                  <div className="border-status-warning/30 bg-status-warning/10 text-status-warning flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-xs leading-relaxed">
                    <span>{t('platformStoredKeyWarning')}</span>
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmOpen(true)}
                        disabled={disabled}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 aria-hidden className="size-3.5" />
                        {t('delete')}
                      </Button>
                    </div>
                  </div>
                )
              ) : null}
            </>
          ) : clearPending ? (
            <div className="border-status-warning/30 bg-status-warning/10 text-status-warning flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
              <span>{t('willDeleteOnSave')}</span>
              <button
                type="button"
                onClick={onUndoClear}
                disabled={disabled}
                className="hover:bg-status-warning/15 focus-visible:ring-status-warning inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
              >
                <RotateCcw aria-hidden className="size-3" />
                {t('undoDelete')}
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reader-ai-api-key">{t('inputLabel')}</Label>
                <div className="relative">
                  <Input
                    id="reader-ai-api-key"
                    name="ai_api_key"
                    type={showKey ? 'text' : 'password'}
                    value={apiKeyInput}
                    onChange={(e) => onApiKeyChange(e.target.value)}
                    placeholder={
                      hasStoredKey ? t('replacePlaceholder') : t('placeholder')
                    }
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={4096}
                    disabled={disabled}
                    className="pr-10"
                    aria-describedby="reader-ai-api-key-hint"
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
                  id="reader-ai-api-key-hint"
                  className="text-muted-foreground text-xs leading-relaxed"
                >
                  {hasStoredKey
                    ? t('storedHint')
                    : t('newKeyHint', { provider: providerName })}
                </p>
              </div>

              {hasStoredKey && providerChanged && !newKeyPresent ? (
                <p className="text-status-warning text-xs">
                  {t('providerChangeHint')}
                </p>
              ) : null}
              {hasStoredKey && newKeyPresent ? (
                <p className="text-status-warning text-xs">
                  {t('willReplaceOnSave')}
                </p>
              ) : null}

              {hasStoredKey ? (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmOpen(true)}
                    disabled={disabled}
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 aria-hidden className="size-3.5" />
                    {t('delete')}
                  </Button>
                </div>
              ) : null}
            </>
          )}

          <p className="text-muted-foreground flex items-start gap-2 text-xs leading-relaxed">
            <KeyRound aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>{t('encryptionNote')}</span>
          </p>
        </div>
      </div>

      <AlertDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!disabled) setConfirmOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('deleteDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disabled}>
              {t('cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={disabled}
              onClick={() => {
                onConfirmClear();
                setConfirmOpen(false);
              }}
            >
              {t('deleteConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
