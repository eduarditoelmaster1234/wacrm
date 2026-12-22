import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migrationsDir = join(process.cwd(), 'supabase', 'migrations')
const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()
const sql = readFileSync(
  join(migrationsDir, '071_payment_receipts_and_capi.sql'),
  'utf8',
)
const latestSql = readFileSync(
  join(migrationsDir, '072_receipt_reader_byok_and_limit.sql'),
  'utf8',
)
const anthropicOnlySql = readFileSync(
  join(migrationsDir, '073_receipt_ai_anthropic_only.sql'),
  'utf8',
)

describe('migration 071_payment_receipts_and_capi', () => {
  it('is applied before the latest receipt-reader migration and follows idempotent conventions', () => {
    expect(files).toContain('071_payment_receipts_and_capi.sql')
    expect(files).toContain('072_receipt_reader_byok_and_limit.sql')
    expect(files.at(-1)).toBe('073_receipt_ai_anthropic_only.sql')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS meta_capi_configs')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS payment_receipts')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS payment_receipt_jobs')
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
  })

  it('links receipts to internal message UUIDs and account-scoped entities', () => {
    expect(sql).toMatch(
      /message_id UUID REFERENCES messages\(id\) ON DELETE SET NULL/,
    )
    expect(sql).toContain('conversation_id UUID NOT NULL REFERENCES conversations(id)')
    expect(sql).toContain('contact_id UUID NOT NULL REFERENCES contacts(id)')
    expect(sql).toContain('account_id UUID NOT NULL REFERENCES accounts(id)')
  })

  it('enforces config/data validations in SQL', () => {
    expect(sql).toMatch(/ai_provider IN \('gemini', 'anthropic', 'openai', 'platform_default'\)/)
    expect(sql).toMatch(/approval_mode IN \('auto', 'manual'\)/)
    expect(sql).toContain('max_receipt_age_hours BETWEEN 1 AND 720')
    expect(sql).toContain('monthly_receipt_limit >= 0')
    expect(sql).toContain('receipts_used_this_month >= 0')
    expect(sql).toContain(
      "status IN (\n      'processing', 'approved', 'pending_review', 'duplicate',\n      'suspect_fake', 'rejected', 'error'\n    )",
    )
    expect(sql).toContain('enabled_requires_credentials')
  })

  it('creates binary and operation dedup indexes with the right states', () => {
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_receipts_account_image_sha\s+ON payment_receipts\(account_id, image_sha256\)\s+WHERE image_sha256 IS NOT NULL;/,
    )
    const opIndexStart = sql.indexOf(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_receipts_account_operation_active',
    )
    expect(opIndexStart).toBeGreaterThan(-1)
    const opIndex = sql.slice(opIndexStart, opIndexStart + 500)
    expect(opIndex).toContain("status IN ('processing', 'approved', 'pending_review', 'suspect_fake')")
    expect(opIndex).not.toContain("'duplicate'")
    expect(opIndex).not.toContain("'rejected'")
    expect(opIndex).not.toContain("'error'")
    expect(sql).toContain('idx_payment_receipts_account_message_unique')
  })

  it('enables RLS on every new table with membership-based policies', () => {
    expect(sql).toContain('ALTER TABLE meta_capi_configs ENABLE ROW LEVEL SECURITY;')
    expect(sql).toContain('ALTER TABLE payment_receipts ENABLE ROW LEVEL SECURITY;')
    expect(sql).toContain('ALTER TABLE payment_receipt_jobs ENABLE ROW LEVEL SECURITY;')
    expect(sql).toContain("is_account_member(account_id, 'admin')")
    expect(sql).toContain('CREATE POLICY payment_receipts_select ON payment_receipts')
    expect(sql).toContain('USING (is_account_member(account_id))')
    expect(sql).not.toMatch(/USING\s*\(\s*true\s*\)/i)
  })

  it('keeps encrypted token columns away from authenticated clients', () => {
    expect(sql).toContain(
      'REVOKE ALL ON TABLE meta_capi_configs FROM PUBLIC, anon, authenticated;',
    )
    const grantStart = sql.indexOf('GRANT SELECT (')
    const grantEnd = sql.indexOf(') ON meta_capi_configs TO authenticated;')
    expect(grantStart).toBeGreaterThan(-1)
    expect(grantEnd).toBeGreaterThan(grantStart)
    const grantedColumns = sql.slice(grantStart, grantEnd)
    expect(grantedColumns).not.toContain('access_token_encrypted')
    expect(grantedColumns).not.toContain('ai_api_key_encrypted')
    expect(sql).not.toMatch(/GRANT (SELECT|INSERT|UPDATE|DELETE)[^;]*payment_receipt_jobs[^;]*TO authenticated/i)
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE)[^;]*payment_receipts[^;]*TO authenticated/i)
  })

  it('adds SECURITY DEFINER helpers with fixed search_path and service_role-only execute', () => {
    expect(sql).toMatch(/reserve_receipt_quota[\s\S]*?FOR UPDATE;/)
    expect(sql).toMatch(/claim_payment_receipt_jobs[\s\S]*?FOR UPDATE SKIP LOCKED/)
    expect(sql).toMatch(/claim_due_capi_receipts[\s\S]*?FOR UPDATE SKIP LOCKED/)
    expect(sql).toContain('claim_payment_receipt_job(')
    expect(sql).toContain('claim_receipt_for_capi(')
    for (const fn of [
      'reserve_receipt_quota',
      'claim_payment_receipt_job',
      'claim_payment_receipt_jobs',
      'reap_exhausted_payment_receipt_jobs',
      'claim_receipt_for_capi',
      'claim_due_capi_receipts',
    ]) {
      expect(sql).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`,
        ),
      )
      expect(sql).toMatch(
        new RegExp(
          `GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO service_role;`,
        ),
      )
    }
    expect(sql.match(/SECURITY DEFINER/g)?.length ?? 0).toBeGreaterThanOrEqual(6)
    expect(sql.match(/SET search_path = public/g)?.length ?? 0).toBeGreaterThanOrEqual(6)
  })

  it('guards account immutability, CAPI idempotency and cross-account relations', () => {
    expect(sql).toContain('enforce_payment_receipt_integrity')
    expect(sql).toContain("payment_receipts.account_id is immutable")
    expect(sql).toContain('payment_receipts.capi_event_id is immutable once set')
    expect(sql).toContain('payment_receipts.capi_sent cannot be reset to false')
    expect(sql).toContain('payment_receipts.conversation_id does not belong to account')
    expect(sql).toContain('enforce_payment_receipt_job_integrity')
    expect(sql).toContain('enforce_meta_capi_config_integrity')
  })
})

describe('migration 072_receipt_reader_byok_and_limit', () => {
  it('raises the default and existing old-default limits to 5,000 only', () => {
    expect(latestSql).toMatch(
      /ALTER COLUMN monthly_receipt_limit SET DEFAULT 5000;/,
    )
    expect(latestSql).toMatch(
      /UPDATE public\.meta_capi_configs\s+SET monthly_receipt_limit = 5000\s+WHERE monthly_receipt_limit = 50;/,
    )
  })

  it('removes platform_default while preserving other data', () => {
    expect(latestSql).toContain('ALTER COLUMN ai_provider DROP NOT NULL;')
    expect(latestSql).toContain('ALTER COLUMN ai_provider DROP DEFAULT;')
    expect(latestSql).toContain("WHERE ai_provider = 'platform_default';")
    expect(latestSql).toContain(
      "OR ai_provider IN ('gemini', 'anthropic', 'openai')",
    )
    expect(latestSql).toContain('ai_provider IS NULL')
    expect(latestSql).toContain('SET enabled = FALSE')
    expect(latestSql).not.toContain('DROP TABLE')
    expect(latestSql).not.toContain('DELETE FROM')
  })
})


describe('migration 073_receipt_ai_anthropic_only', () => {
  it('pauses active rows without valid Anthropic credentials', () => {
    expect(anthropicOnlySql).toMatch(
      /UPDATE public\.meta_capi_configs\s+SET enabled = FALSE\s+WHERE enabled = TRUE[\s\S]*?ai_provider IS DISTINCT FROM 'anthropic'[\s\S]*?ai_api_key_encrypted IS NULL/,
    )
  })

  it('normalizes legacy provider/model values without deleting keys or rows', () => {
    expect(anthropicOnlySql).toMatch(
      /UPDATE public\.meta_capi_configs\s+SET ai_provider = NULL,\s+ai_model = NULL\s+WHERE ai_provider IS NOT NULL\s+AND ai_provider <> 'anthropic';/,
    )
    expect(anthropicOnlySql).not.toContain('ai_api_key_encrypted = NULL')
    expect(anthropicOnlySql).not.toContain('DELETE FROM')
    expect(anthropicOnlySql).not.toContain('DROP TABLE')
  })

  it('tightens the provider constraint to anthropic or null', () => {
    expect(anthropicOnlySql).toContain('DROP CONSTRAINT meta_capi_configs_ai_provider_valid')
    expect(anthropicOnlySql).toMatch(/ai_provider = 'anthropic'/)
    expect(anthropicOnlySql).not.toMatch(/ai_provider IN \('gemini'/)
  })
})
