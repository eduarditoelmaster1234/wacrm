'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/dashboard/skeleton';
import { PaymentsFailureAlert } from './payments-failure-alert';
import { ReceiptApprovalSecurityCard } from './receipt-approval-security-card';
import { ReceiptReaderPanel } from './receipt-reader-panel';
import { useCapiConfig } from './use-capi-config';

function ConfigurationSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Card size="sm">
        <CardContent className="grid gap-4 p-4 md:grid-cols-2">
          <div className="flex flex-col gap-2.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-full max-w-sm" />
            <Skeleton className="h-14 w-full rounded-xl" />
          </div>
          <div className="flex flex-col gap-2.5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-1.5 w-full rounded-full" />
            <Skeleton className="h-3 w-40" />
          </div>
        </CardContent>
      </Card>
      <div className="border-border/70 bg-card rounded-2xl border p-4">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="mt-2 h-3 w-72 max-w-full" />
        <Skeleton className="mt-4 h-28 w-full rounded-xl" />
      </div>
    </div>
  );
}

/**
 * Renders the receipts configuration blocks in their final order:
 * automatic processing + monthly usage, then approval & security.
 * Both share one config fetch/update source of truth.
 */
export function ReceiptConfigurationPanels() {
  const {
    accountId,
    canEditSettings,
    profileLoading,
    config,
    loading,
    loadError,
    saving,
    retry,
    update,
  } = useCapiConfig();

  if (profileLoading) return null;
  if (!canEditSettings || !accountId) return null;

  if (loading && !config) return <ConfigurationSkeleton />;

  if (loadError || !config) {
    if (!loadError) return null;
    return (
      <PaymentsFailureAlert
        failure={loadError}
        onRetry={() => void retry()}
        retrying={loading}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ReceiptReaderPanel
        config={config}
        saving={saving}
        onToggle={(enabled) => update({ enabled })}
      />
      <ReceiptApprovalSecurityCard
        key={JSON.stringify({
          approval_mode: config.approval_mode,
          default_currency: config.default_currency,
          allowed_aliases: config.allowed_aliases,
        })}
        config={config}
        saving={saving}
        onSave={(patch) => update(patch)}
      />
    </div>
  );
}
