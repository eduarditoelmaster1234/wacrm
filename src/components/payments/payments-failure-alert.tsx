'use client';

import {
  AlertTriangle,
  Database,
  Loader2,
  LockKeyhole,
  RefreshCw,
  ServerCrash,
  WifiOff,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  paymentsFailureDiagnostic,
  type PaymentsApiFailure,
} from '@/lib/payments-ui/api-error';

const FAILURE_ICON: Record<PaymentsApiFailure['kind'], typeof AlertTriangle> = {
  unavailable_schema: Database,
  encryption_misconfigured: LockKeyhole,
  unauthorized: LockKeyhole,
  forbidden: LockKeyhole,
  server: ServerCrash,
  network: WifiOff,
  unexpected: AlertTriangle,
};

const FAILURE_COPY: Record<
  PaymentsApiFailure['kind'],
  { title: string; description: string }
> = {
  unavailable_schema: {
    title: 'schemaTitle',
    description: 'schemaDescription',
  },
  encryption_misconfigured: {
    title: 'encryptionTitle',
    description: 'encryptionDescription',
  },
  unauthorized: {
    title: 'unauthorizedTitle',
    description: 'unauthorizedDescription',
  },
  forbidden: {
    title: 'forbiddenTitle',
    description: 'forbiddenDescription',
  },
  server: {
    title: 'serverTitle',
    description: 'serverDescription',
  },
  network: {
    title: 'networkTitle',
    description: 'networkDescription',
  },
  unexpected: {
    title: 'unexpectedTitle',
    description: 'unexpectedDescription',
  },
};

export function PaymentsFailureAlert({
  failure,
  onRetry,
  retrying = false,
}: {
  failure: PaymentsApiFailure;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const t = useTranslations('PaymentsErrors');
  const copy = FAILURE_COPY[failure.kind];
  const Icon = FAILURE_ICON[failure.kind];
  const title = t(copy.title);
  const description = t(copy.description);
  const diagnostic = paymentsFailureDiagnostic(failure);
  const detail =
    failure.message &&
    failure.message !== title &&
    failure.message !== description
      ? failure.message
      : null;

  return (
    <Alert
      variant="destructive"
      className="border-destructive/30 bg-destructive/5"
    >
      <Icon aria-hidden className="size-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        <span>{description}</span>
        {detail ? (
          <span className="text-destructive/80 text-xs break-words">
            {detail}
          </span>
        ) : null}
        {diagnostic ? (
          <span className="text-destructive/75 font-mono text-[11px]">
            {t('diagnostic')}: {diagnostic}
          </span>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          disabled={retrying}
          aria-busy={retrying}
        >
          {retrying ? (
            <Loader2 aria-hidden className="size-4 animate-spin" />
          ) : (
            <RefreshCw aria-hidden className="size-4" />
          )}
          {retrying ? t('retrying') : t('retry')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
