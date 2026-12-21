import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import {
  processDueCapiSends,
  processDueReceiptJobs,
} from '@/lib/payments/receipt-processor'

export const maxDuration = 60

/**
 * Protected internal recovery endpoint for the payments backend.
 *
 * Reuses the same shared secret + header convention as the existing
 * `/api/automations/cron` and `/api/flows/cron` endpoints
 * (`AUTOMATION_CRON_SECRET` + `x-cron-secret`). Drains due/stale
 * receipt-processing jobs and retries due CAPI Purchase deliveries.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const jobs = await processDueReceiptJobs({ limit: 20 })
    const capi = await processDueCapiSends({ limit: 20 })
    return NextResponse.json({
      jobs: {
        claimed: jobs.claimed,
        processed: jobs.processed,
        failed: jobs.failed,
        retried: jobs.retried,
      },
      capi: {
        claimed: capi.claimed,
        sent: capi.sent,
        failed: capi.failed,
      },
    })
  } catch (err) {
    console.error(
      '[payments/cron] recovery failed:',
      err instanceof Error ? err.message : err,
    )
    return NextResponse.json(
      { error: 'No se pudieron procesar los trabajos pendientes.' },
      { status: 500 },
    )
  }
}
