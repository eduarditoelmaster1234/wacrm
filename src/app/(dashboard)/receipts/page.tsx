'use client';

import { Suspense } from 'react';

import { ReceiptsView } from '@/components/payments/receipts-view';

// `ReceiptsView` reads filters/pagination from the URL, which requires a
// Suspense boundary in Next.js App Router.
export default function ReceiptsPage() {
  return (
    <Suspense fallback={null}>
      <ReceiptsView />
    </Suspense>
  );
}
