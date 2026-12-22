import crypto from 'node:crypto'

// Minimal in-memory Supabase-compatible client used by payments tests.
// It implements only the query-builder surface and RPCs the payments
// modules use, including the unique constraints/leasing semantics that
// matter for idempotency and concurrency tests.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

interface Filter {
  (row: Row): boolean
}

interface QueryError {
  code?: string
  message: string
}

const BLOCKING_OPERATION_STATUSES = new Set([
  'processing',
  'approved',
  'pending_review',
  'suspect_fake',
])

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
}

function nowIso(): string {
  return new Date().toISOString()
}

function projectRow(row: Row, columns: string): Row {
  const cols = columns
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
  if (cols.length === 0 || cols.includes('*')) return clone(row)
  const out: Row = {}
  for (const col of cols) {
    out[col] = clone(row[col])
  }
  return out
}

class FakeQueryBuilder implements PromiseLike<{
  data: unknown
  error: QueryError | null
  count?: number | null
}> {
  private db: FakeDb
  private table: string
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
  private payload: Row | Row[] | null = null
  private filters: Filter[] = []
  private selectColumns = '*'
  private wantsCount = false
  private singleMode: 'single' | 'maybeSingle' | null = null
  private orderBy: { col: string; ascending: boolean } | null = null
  private limitN: number | null = null
  private rangeStart: number | null = null
  private rangeEnd: number | null = null
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } | null = null
  private selectCalled = false

  constructor(db: FakeDb, table: string) {
    this.db = db
    this.table = table
  }

  select(columns = '*', options?: { count?: string }): this {
    this.selectColumns = columns
    this.selectCalled = true
    if (options?.count) this.wantsCount = true
    return this
  }

  insert(payload: Row | Row[]): this {
    this.op = 'insert'
    this.payload = payload
    return this
  }

  update(payload: Row): this {
    this.op = 'update'
    this.payload = payload
    return this
  }

  upsert(payload: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.op = 'upsert'
    this.payload = payload
    this.upsertOptions = options ?? null
    return this
  }

  delete(): this {
    this.op = 'delete'
    return this
  }

  eq(col: string, val: unknown): this {
    this.filters.push((row) => row[col] === val)
    return this
  }

  neq(col: string, val: unknown): this {
    this.filters.push((row) => row[col] !== val)
    return this
  }

  in(col: string, vals: unknown[]): this {
    this.filters.push((row) => vals.includes(row[col]))
    return this
  }

  is(col: string, val: unknown): this {
    if (val === null) this.filters.push((row) => row[col] === null || row[col] === undefined)
    else this.filters.push((row) => row[col] === val)
    return this
  }

  gte(col: string, val: unknown): this {
    this.filters.push((row) => String(row[col]) >= String(val))
    return this
  }

  lte(col: string, val: unknown): this {
    this.filters.push((row) => String(row[col]) <= String(val))
    return this
  }

  lt(col: string, val: unknown): this {
    this.filters.push((row) => String(row[col]) < String(val))
    return this
  }

  gt(col: string, val: unknown): this {
    this.filters.push((row) => String(row[col]) > String(val))
    return this
  }

  or(expression: string): this {
    const conditions = expression.split(',').map((c) => c.trim())
    this.filters.push((row) =>
      conditions.some((cond) => {
        const [col, op, ...rest] = cond.split('.')
        const value = rest.join('.')
        if (op === 'is' && value === 'null') {
          return row[col] === null || row[col] === undefined
        }
        if (op === 'lt') return String(row[col]) < value
        if (op === 'eq') return String(row[col]) === value
        return false
      }),
    )
    return this
  }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.orderBy = { col, ascending: opts?.ascending !== false }
    return this
  }

  limit(n: number): this {
    this.limitN = n
    return this
  }

  range(start: number, end: number): this {
    this.rangeStart = start
    this.rangeEnd = end
    return this
  }

  maybeSingle(): this {
    this.singleMode = 'maybeSingle'
    return this
  }

  single(): this {
    this.singleMode = 'single'
    return this
  }

  then<TResult1 = { data: unknown; error: QueryError | null; count?: number | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: QueryError | null; count?: number | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected)
  }

  private matched(rows: Row[]): Row[] {
    return rows.filter((row) => this.filters.every((f) => f(row)))
  }

  private rows(): Row[] {
    if (!this.db.tables[this.table]) this.db.tables[this.table] = []
    return this.db.tables[this.table]
  }

  private applyDefaults(table: string, row: Row): Row {
    if (table === 'payment_receipts') {
      if (row.status === undefined) row.status = 'processing'
      if (row.rejection_reason === undefined) row.rejection_reason = null
      if (row.processing_error === undefined) row.processing_error = null
      if (row.visual_tampering_flags === undefined) row.visual_tampering_flags = []
      if (row.is_receipt === undefined) row.is_receipt = null
      if (row.raw_ai_json === undefined) row.raw_ai_json = null
      if (row.duplicate_of_receipt_id === undefined) row.duplicate_of_receipt_id = null
      if (row.capi_event_id === undefined) row.capi_event_id = null
      if (row.capi_event_time === undefined) row.capi_event_time = null
      if (row.capi_sent === undefined) row.capi_sent = false
      if (row.capi_sent_at === undefined) row.capi_sent_at = null
      if (row.capi_response === undefined) row.capi_response = null
      if (row.capi_attempts === undefined) row.capi_attempts = 0
      if (row.capi_next_attempt_at === undefined) row.capi_next_attempt_at = null
      if (row.capi_locked_until === undefined) row.capi_locked_until = null
      if (row.capi_last_error === undefined) row.capi_last_error = null
      if (row.capi_permanent_error === undefined) row.capi_permanent_error = false
      if (row.reviewed_by === undefined) row.reviewed_by = null
      if (row.reviewed_at === undefined) row.reviewed_at = null
      if (row.ctwa_clid === undefined) row.ctwa_clid = null
      if (row.waba_id === undefined) row.waba_id = null
    }
    if (table === 'payment_receipt_jobs') {
      if (row.status === undefined) row.status = 'pending'
      if (row.attempts === undefined) row.attempts = 0
      if (row.max_attempts === undefined) row.max_attempts = 4
      if (row.available_at === undefined) row.available_at = nowIso()
      if (row.locked_at === undefined) row.locked_at = null
      if (row.locked_until === undefined) row.locked_until = null
      if (row.lease_owner === undefined) row.lease_owner = null
      if (row.last_error === undefined) row.last_error = null
      if (row.result === undefined) row.result = null
      if (row.receipt_id === undefined) row.receipt_id = null
      if (row.payload === undefined) row.payload = {}
    }
    return row
  }

  private validateUnique(candidate: Row, ignoreRow?: Row): QueryError | null {
    const rows = this.rows().filter((r) => r !== ignoreRow)
    if (this.table === 'meta_capi_configs') {
      if (rows.some((r) => r.account_id === candidate.account_id)) {
        return { code: '23505', message: 'duplicate key meta_capi_configs account_id' }
      }
    }
    if (this.table === 'payment_receipts') {
      if (
        candidate.message_id &&
        rows.some(
          (r) =>
            r.account_id === candidate.account_id &&
            r.message_id === candidate.message_id,
        )
      ) {
        return { code: '23505', message: 'duplicate key payment_receipts account_id,message_id' }
      }
      if (
        candidate.image_sha256 &&
        rows.some(
          (r) =>
            r.account_id === candidate.account_id &&
            r.image_sha256 === candidate.image_sha256,
        )
      ) {
        return { code: '23505', message: 'duplicate key payment_receipts account_id,image_sha256' }
      }
      if (
        candidate.operation_id &&
        BLOCKING_OPERATION_STATUSES.has(String(candidate.status)) &&
        rows.some(
          (r) =>
            r.account_id === candidate.account_id &&
            r.operation_id === candidate.operation_id &&
            BLOCKING_OPERATION_STATUSES.has(String(r.status)),
        )
      ) {
        return { code: '23505', message: 'duplicate key payment_receipts account_id,operation_id' }
      }
      if (
        candidate.capi_event_id &&
        rows.some((r) => r.capi_event_id === candidate.capi_event_id)
      ) {
        return { code: '23505', message: 'duplicate key payment_receipts capi_event_id' }
      }
    }
    if (this.table === 'payment_receipt_jobs') {
      if (
        rows.some(
          (r) =>
            r.account_id === candidate.account_id &&
            r.kind === candidate.kind &&
            r.dedupe_key === candidate.dedupe_key,
        )
      ) {
        return { code: '23505', message: 'duplicate key payment_receipt_jobs dedupe' }
      }
    }
    return null
  }

  private execute(): {
    data: unknown
    error: QueryError | null
    count?: number | null
  } {
    // Note: shapeResult intentionally returns a mutable object so select
    // with { count: 'exact' } can attach the total before returning.
    const tableRows = this.rows()
    if (this.op === 'insert') {
      const inputs = Array.isArray(this.payload) ? this.payload : [this.payload as Row]
      const inserted: Row[] = []
      for (const input of inputs) {
        const row: Row = this.applyDefaults(this.table, clone(input))
        row.id = row.id ?? crypto.randomUUID()
        row.created_at = row.created_at ?? nowIso()
        row.updated_at = row.updated_at ?? nowIso()
        const uniqueErr = this.validateUnique(row)
        if (uniqueErr) return { data: null, error: uniqueErr }
        tableRows.push(row)
        inserted.push(row)
      }
      return this.shapeResult(inserted)
    }

    if (this.op === 'update') {
      const matched = this.matched(tableRows)
      const updated: Row[] = []
      for (const row of matched) {
        const candidate: Row = { ...row, ...(this.payload as Row) }
        const uniqueErr = this.validateUnique(candidate, row)
        if (uniqueErr) return { data: null, error: uniqueErr }
      }
      for (const row of matched) {
        Object.assign(row, this.payload as Row)
        updated.push(row)
      }
      return this.shapeResult(updated)
    }

    if (this.op === 'upsert') {
      const inputs = Array.isArray(this.payload) ? this.payload : [this.payload as Row]
      const conflictCols = (this.upsertOptions?.onConflict ?? 'id')
        .split(',')
        .map((c) => c.trim())
      const changed: Row[] = []
      for (const input of inputs) {
        const existing = tableRows.find((r) =>
          conflictCols.every((col) => r[col] === input[col]),
        )
        if (existing) {
          if (this.upsertOptions?.ignoreDuplicates) continue
          Object.assign(existing, clone(input))
          changed.push(existing)
          continue
        }
        const row: Row = this.applyDefaults(this.table, clone(input))
        row.id = row.id ?? crypto.randomUUID()
        row.created_at = row.created_at ?? nowIso()
        row.updated_at = row.updated_at ?? nowIso()
        const uniqueErr = this.validateUnique(row)
        if (uniqueErr) return { data: null, error: uniqueErr }
        tableRows.push(row)
        changed.push(row)
      }
      return this.shapeResult(changed)
    }

    if (this.op === 'delete') {
      const matched = this.matched(tableRows)
      for (const row of matched) {
        const idx = tableRows.indexOf(row)
        if (idx >= 0) tableRows.splice(idx, 1)
      }
      return this.shapeResult(matched)
    }

    // select
    let result = this.matched(tableRows).map(clone)
    const total = result.length
    if (this.orderBy) {
      const { col, ascending } = this.orderBy
      result.sort((a, b) => {
        const av = a[col]
        const bv = b[col]
        if (av === bv) return 0
        const cmp = av > bv ? 1 : -1
        return ascending ? cmp : -cmp
      })
    }
    if (this.rangeStart !== null && this.rangeEnd !== null) {
      result = result.slice(this.rangeStart, this.rangeEnd + 1)
    }
    if (this.limitN !== null) {
      result = result.slice(0, this.limitN)
    }
    const projected = result.map((row) =>
      this.selectCalled ? projectRow(row, this.selectColumns) : row,
    )
    const shaped = this.shapeResult(projected)
    if (this.wantsCount) {
      return { data: shaped.data, error: shaped.error, count: total }
    }
    return shaped
  }

  private shapeResult(rows: Row[]): {
    data: unknown
    error: QueryError | null
    count?: number | null
  } {
    if (this.singleMode === 'maybeSingle') {
      return { data: rows[0] ? clone(rows[0]) : null, error: null }
    }
    if (this.singleMode === 'single') {
      if (rows.length !== 1) {
        return {
          data: null,
          error: {
            code: 'PGRST116',
            message: `expected 1 row, got ${rows.length}`,
          },
        }
      }
      return { data: clone(rows[0]), error: null }
    }
    if (this.op !== 'select' && !this.selectCalled) {
      return { data: null, error: null }
    }
    return { data: rows.map(clone), error: null }
  }
}

export class FakeDb {
  tables: Record<string, Row[]> = {}
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = []
  storageFiles = new Map<string, Buffer>()
  private idCounter = 0

  reset(): void {
    this.tables = {}
    this.rpcCalls = []
    this.storageFiles.clear()
    this.idCounter = 0
  }

  seed(table: string, rows: Row[]): void {
    if (!this.tables[table]) this.tables[table] = []
    this.tables[table].push(...rows.map((r) => clone(r)))
  }

  rows(table: string): Row[] {
    return this.tables[table] ?? []
  }

  from(table: string): FakeQueryBuilder {
    return new FakeQueryBuilder(this, table)
  }

  nextId(prefix = 'id'): string {
    this.idCounter += 1
    return `${prefix}-${this.idCounter}`
  }

  private findConfig(accountId: string): Row | undefined {
    return this.rows('meta_capi_configs').find((r) => r.account_id === accountId)
  }

  private dueJob(job: Row, now: number): boolean {
    if ((job.attempts ?? 0) >= (job.max_attempts ?? 4)) return false
    if (job.status === 'pending') {
      return new Date(job.available_at ?? 0).getTime() <= now
    }
    if (job.status === 'running') {
      return (
        !job.locked_until || new Date(job.locked_until).getTime() <= now
      )
    }
    return false
  }

  private claimJob(job: Row, args: Record<string, unknown>): Row {
    const now = new Date()
    const lease = Math.min(
      Math.max(Number(args.p_lease_seconds ?? 60), 1),
      3600,
    )
    job.status = 'running'
    job.attempts = Number(job.attempts ?? 0) + 1
    job.locked_at = now.toISOString()
    job.locked_until = new Date(now.getTime() + lease * 1000).toISOString()
    job.lease_owner = args.p_worker_id ?? 'worker'
    job.updated_at = now.toISOString()
    return job
  }

  private capiDue(receipt: Row, now: number, respectSchedule = true): boolean {
    if (receipt.status !== 'approved') return false
    if (receipt.capi_sent) return false
    if (receipt.capi_permanent_error) return false
    if ((receipt.capi_attempts ?? 0) >= 8) return false
    if (
      receipt.capi_locked_until &&
      new Date(receipt.capi_locked_until).getTime() > now
    ) {
      return false
    }
    if (
      respectSchedule &&
      receipt.capi_next_attempt_at &&
      new Date(receipt.capi_next_attempt_at).getTime() > now
    ) {
      return false
    }
    return true
  }

  private claimCapi(receipt: Row, leaseSeconds: number): Row {
    const now = new Date()
    const lease = Math.min(Math.max(leaseSeconds, 1), 3600)
    receipt.capi_attempts = Number(receipt.capi_attempts ?? 0) + 1
    receipt.capi_locked_until = new Date(now.getTime() + lease * 1000).toISOString()
    receipt.updated_at = now.toISOString()
    return receipt
  }

  async rpc(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<{ data: unknown; error: QueryError | null }> {
    this.rpcCalls.push({ name, args })

    if (name === 'reserve_receipt_quota') {
      const accountId = String(args.p_account_id ?? '')
      const config = this.findConfig(accountId)
      if (!config) {
        return {
          data: { reserved: false, reason: 'not_configured' },
          error: null,
        }
      }
      const now = args.p_now ? new Date(String(args.p_now)) : new Date()
      const resetAt = config.quota_reset_at ? new Date(config.quota_reset_at) : null
      if (!resetAt || now.getTime() >= resetAt.getTime()) {
        config.receipts_used_this_month = 0
        const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
        config.quota_reset_at = next.toISOString()
      }
      const used = Number(config.receipts_used_this_month ?? 0)
      const limit = Number(config.monthly_receipt_limit ?? 0)
      if (limit <= 0 || used >= limit) {
        return {
          data: {
            reserved: false,
            reason: 'quota_exceeded',
            used,
            limit,
            reset_at: config.quota_reset_at,
          },
          error: null,
        }
      }
      config.receipts_used_this_month = used + 1
      return {
        data: {
          reserved: true,
          used: used + 1,
          limit,
          reset_at: config.quota_reset_at,
        },
        error: null,
      }
    }

    if (name === 'claim_payment_receipt_job') {
      const job = this.rows('payment_receipt_jobs').find(
        (r) => r.id === args.p_job_id,
      )
      if (!job || !this.dueJob(job, Date.now())) {
        return { data: [], error: null }
      }
      return { data: [this.claimJob(job, args)], error: null }
    }

    if (name === 'claim_payment_receipt_jobs') {
      const limit = Math.min(Math.max(Number(args.p_limit ?? 20), 1), 200)
      const due = this.rows('payment_receipt_jobs')
        .filter((job) => this.dueJob(job, Date.now()))
        .sort(
          (a, b) =>
            new Date(a.available_at ?? 0).getTime() -
            new Date(b.available_at ?? 0).getTime(),
        )
        .slice(0, limit)
      const claimed = due.map((job) => this.claimJob(job, args))
      return { data: claimed, error: null }
    }

    if (name === 'reap_exhausted_payment_receipt_jobs') {
      let count = 0
      const now = Date.now()
      for (const job of this.rows('payment_receipt_jobs')) {
        if (
          job.status === 'running' &&
          Number(job.attempts ?? 0) >= Number(job.max_attempts ?? 0) &&
          (!job.locked_until ||
            new Date(job.locked_until).getTime() <= now)
        ) {
          job.status = 'failed'
          job.locked_at = null
          job.locked_until = null
          job.lease_owner = null
          job.last_error = job.last_error ?? 'lease_expired_max_attempts'
          job.updated_at = new Date().toISOString()
          count += 1
        }
      }
      return { data: count, error: null }
    }

    if (name === 'claim_receipt_for_capi') {
      const receipt = this.rows('payment_receipts').find(
        (r) => r.id === args.p_receipt_id,
      )
      if (!receipt || !this.capiDue(receipt, Date.now(), false)) {
        return { data: [], error: null }
      }
      return {
        data: [this.claimCapi(receipt, Number(args.p_lease_seconds ?? 60))],
        error: null,
      }
    }

    if (name === 'claim_due_capi_receipts') {
      const limit = Math.min(Math.max(Number(args.p_limit ?? 20), 1), 200)
      const now = Date.now()
      const due = this.rows('payment_receipts')
        .filter((r) => this.capiDue(r, now))
        .sort((a, b) => {
          const av = a.capi_next_attempt_at
            ? new Date(a.capi_next_attempt_at).getTime()
            : -Infinity
          const bv = b.capi_next_attempt_at
            ? new Date(b.capi_next_attempt_at).getTime()
            : -Infinity
          if (av !== bv) return av - bv
          return String(a.created_at).localeCompare(String(b.created_at))
        })
        .slice(0, limit)
      const claimed = due.map((r) =>
        this.claimCapi(r, Number(args.p_lease_seconds ?? 60)),
      )
      return { data: claimed, error: null }
    }

    return { data: null, error: { message: `unknown rpc ${name}` } }
  }

  storage = {
    from: (bucket: string) => ({
      download: async (path: string) => {
        const buffer = this.storageFiles.get(path)
        if (!buffer) {
          return {
            data: null,
            error: { message: `object not found: ${bucket}/${path}` },
          }
        }
        return {
          data: new Blob([new Uint8Array(buffer)]),
          error: null,
        }
      },
    }),
  }
}

export function makeReceiptConfig(overrides: Row = {}): Row {
  return {
    id: 'cfg-1',
    account_id: 'acc-1',
    enabled: true,
    dataset_id: '1234567890',
    access_token_encrypted: null,
    test_event_code: null,
    default_currency: 'ARS',
    approval_mode: 'manual',
    allowed_aliases: [],
    max_receipt_age_hours: 24,
    min_confidence_score: 0.75,
    ai_provider: 'anthropic',
    ai_model: null,
    ai_api_key_encrypted: 'seed-ai-key',
    plan_tier: 'free',
    monthly_receipt_limit: 5000,
    receipts_used_this_month: 0,
    quota_reset_at: null,
    created_at: nowIso(),
    updated_at: nowIso(),
    ...overrides,
  }
}
