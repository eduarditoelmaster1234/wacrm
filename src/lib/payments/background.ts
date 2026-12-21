import * as nextServer from 'next/server'

/**
 * Schedule work after the HTTP response using Next.js `after()`.
 * Uses a namespace import so test mocks that only expose NextResponse
 * still load; in production `after` is always defined and is always
 * preferred over a detached promise.
 */
export function scheduleAfter(task: () => Promise<void> | void): void {
  const afterFn = (
    nextServer as unknown as {
      after?: (cb: () => Promise<void> | void) => void
    }
  ).after
  if (typeof afterFn === 'function') {
    afterFn(async () => {
      try {
        await task()
      } catch (err) {
        console.error(
          '[payments] background task failed:',
          err instanceof Error ? err.message : err,
        )
      }
    })
    return
  }
  // Fallback for non-Next runtimes / incomplete test mocks.
  void Promise.resolve()
    .then(task)
    .catch((err) => {
      console.error(
        '[payments] background task failed:',
        err instanceof Error ? err.message : err,
      )
    })
}
