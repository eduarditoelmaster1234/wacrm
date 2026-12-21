'use client';

import { AlertTriangle, CheckCircle2, Loader2, Save } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

export function SaveConfigCard({
  dirty,
  saving,
  justSaved,
  error,
  onSave,
  onDiscard,
}: {
  dirty: boolean;
  saving: boolean;
  justSaved: boolean;
  error: string | null;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations('Agents.saveCard');

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div aria-live="polite">
          {dirty ? (
            <p className="flex items-center gap-2 text-sm">
              <span
                aria-hidden
                className="bg-status-warning size-2 shrink-0 rounded-full"
              />
              <span className="text-foreground font-medium">
                {t('unsaved')}
              </span>
            </p>
          ) : justSaved ? (
            <p className="text-status-good flex items-center gap-2 text-sm">
              <CheckCircle2 aria-hidden className="size-4 shrink-0" />
              <span className="font-medium">{t('justSaved')}</span>
            </p>
          ) : (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <CheckCircle2 aria-hidden className="size-4 shrink-0" />
              <span>{t('saved')}</span>
            </p>
          )}
        </div>

        {error ? (
          <Alert
            variant="destructive"
            className="border-destructive/30 bg-destructive/5"
          >
            <AlertTriangle aria-hidden className="size-4" />
            <AlertDescription className="text-destructive break-words">
              {error}
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              onClick={onDiscard}
              disabled={saving}
            >
              {t('discard')}
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={onSave}
            disabled={!dirty || saving}
            aria-busy={saving}
          >
            {saving ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : (
              <Save aria-hidden className="size-4" />
            )}
            {saving ? t('saving') : t('save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
