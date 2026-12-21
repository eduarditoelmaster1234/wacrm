-- ============================================================
-- 071_payment_receipts_and_capi.sql
--
-- Backend for the intelligent payment-receipt reader, anti-fraud
-- engine and Meta Conversions API for Business Messaging (WhatsApp).
--
-- What this migration adds
--   1. meta_capi_configs      — one config row per account (CAPI +
--                               receipt-reader AI/quota settings).
--   2. payment_receipts       — one row per analysed inbound file,
--                               with extracted data, status, audit
--                               and CAPI delivery state.
--   3. payment_receipt_jobs   — persistent, leasable processing queue
--                               so an interrupted webhook `after()`
--                               callback can be recovered by cron.
--   4. Atomic SQL helpers for quota reservation, job leasing and
--      CAPI send leasing / outbox recovery. Service-role only.
--   5. Multi-tenant RLS + strict API column grants (encrypted
--      tokens are never selectable by authenticated clients).
--
-- Design notes
--   - messages.message_id is TEXT (Meta's wamid). payment_receipts
--     .message_id is UUID and references messages.id (the internal
--     row id). Do not confuse the two.
--   - There is at most ONE receipt row per binary file per account
--     (partial unique index on image_sha256). A duplicate delivery
--     creates an audit row with status='duplicate', duplicate_of_
--     receipt_id pointing at the original, and image_sha256 NULL
--     (so the unique index still protects the original bytes).
--   - operation_id uniqueness deliberately includes 'processing',
--     'approved', 'pending_review' and 'suspect_fake' (see index
--     below), so a non-rejected operation can never approve twice.
--   - CAPI delivery is an outbox on payment_receipts itself:
--     claim_receipt_for_capi / claim_due_capi_receipts lease a row
--     atomically and bump capi_attempts; a successful send flips
--     capi_sent=true. Meta errors never roll back an approval.
--
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY first.
-- ============================================================

-- ============================================================
-- 1. META_CAPI_CONFIGS
-- ============================================================
CREATE TABLE IF NOT EXISTS meta_capi_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- Meta Dataset ID for the WABA (NOT a Pixel ID). Numeric string.
  dataset_id TEXT,
  access_token_encrypted TEXT,
  test_event_code TEXT,
  default_currency TEXT NOT NULL DEFAULT 'ARS',
  approval_mode TEXT NOT NULL DEFAULT 'manual',
  allowed_aliases TEXT[] NOT NULL DEFAULT '{}',
  max_receipt_age_hours INTEGER NOT NULL DEFAULT 24,
  min_confidence_score NUMERIC(4,3) NOT NULL DEFAULT 0.750,
  ai_provider TEXT NOT NULL DEFAULT 'platform_default',
  ai_model TEXT,
  ai_api_key_encrypted TEXT,
  plan_tier TEXT NOT NULL DEFAULT 'free',
  monthly_receipt_limit INTEGER NOT NULL DEFAULT 50,
  receipts_used_this_month INTEGER NOT NULL DEFAULT 0,
  quota_reset_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT meta_capi_configs_default_currency_iso
    CHECK (default_currency ~ '^[A-Z]{3}$'),
  CONSTRAINT meta_capi_configs_approval_mode_valid
    CHECK (approval_mode IN ('auto', 'manual')),
  CONSTRAINT meta_capi_configs_max_receipt_age_valid
    CHECK (max_receipt_age_hours BETWEEN 1 AND 720),
  CONSTRAINT meta_capi_configs_min_confidence_valid
    CHECK (min_confidence_score >= 0 AND min_confidence_score <= 1),
  CONSTRAINT meta_capi_configs_ai_provider_valid
    CHECK (ai_provider IN ('gemini', 'anthropic', 'openai', 'platform_default')),
  CONSTRAINT meta_capi_configs_dataset_id_format
    CHECK (dataset_id IS NULL OR dataset_id ~ '^[0-9]{1,32}$'),
  CONSTRAINT meta_capi_configs_test_event_code_format
    CHECK (test_event_code IS NULL OR (length(btrim(test_event_code)) BETWEEN 1 AND 128)),
  CONSTRAINT meta_capi_configs_ai_model_nonempty
    CHECK (ai_model IS NULL OR length(btrim(ai_model)) > 0),
  CONSTRAINT meta_capi_configs_monthly_limit_nonnegative
    CHECK (monthly_receipt_limit >= 0),
  CONSTRAINT meta_capi_configs_used_nonnegative
    CHECK (receipts_used_this_month >= 0),
  CONSTRAINT meta_capi_configs_aliases_limit
    CHECK (cardinality(allowed_aliases) <= 200),
  CONSTRAINT meta_capi_configs_enabled_requires_credentials
    CHECK (
      NOT enabled
      OR (dataset_id IS NOT NULL AND access_token_encrypted IS NOT NULL)
    )
);

COMMENT ON TABLE meta_capi_configs IS
  'Per-account configuration for the receipt reader and Meta Conversions API '
  'for Business Messaging (WhatsApp). Encrypted token columns are not '
  'selectable by authenticated clients (see column grants at end).';
COMMENT ON COLUMN meta_capi_configs.dataset_id IS
  'Meta Dataset ID associated with the WhatsApp Business Account (not a Pixel ID).';
COMMENT ON COLUMN meta_capi_configs.receipts_used_this_month IS
  'Platform-key (non-BYOK) AI calls consumed in the current quota period. '
  'Reserved atomically via reserve_receipt_quota().';

-- ============================================================
-- 2. PAYMENT_RECEIPTS
-- ============================================================
CREATE TABLE IF NOT EXISTS payment_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- Internal messages.id (UUID). NOT messages.message_id (TEXT wamid).
  message_id UUID REFERENCES messages(id) ON DELETE SET NULL,

  -- File / evidence
  image_sha256 TEXT,
  media_url TEXT,
  storage_path TEXT,
  mime_type TEXT,
  file_size_bytes BIGINT,

  -- Processing state
  status TEXT NOT NULL DEFAULT 'processing',
  rejection_reason TEXT,
  processing_error TEXT,

  -- Extracted receipt data
  amount NUMERIC(14,2),
  currency TEXT,
  sender_name TEXT,
  sender_cuit TEXT,
  receiver_name TEXT,
  receiver_alias_or_cbu TEXT,
  operation_id TEXT,
  wallet_or_bank TEXT,
  receipt_datetime TIMESTAMPTZ,
  is_receipt BOOLEAN,
  visual_tampering_flags TEXT[] NOT NULL DEFAULT '{}',
  confidence_score NUMERIC(5,4),
  raw_ai_json JSONB,
  duplicate_of_receipt_id UUID REFERENCES payment_receipts(id) ON DELETE SET NULL,

  -- Meta CAPI outbox / delivery state
  capi_event_id TEXT,
  capi_event_time TIMESTAMPTZ,
  capi_sent BOOLEAN NOT NULL DEFAULT FALSE,
  capi_sent_at TIMESTAMPTZ,
  capi_response JSONB,
  capi_attempts INTEGER NOT NULL DEFAULT 0,
  capi_next_attempt_at TIMESTAMPTZ,
  capi_locked_until TIMESTAMPTZ,
  capi_last_error TEXT,
  capi_permanent_error BOOLEAN NOT NULL DEFAULT FALSE,
  ctwa_clid TEXT,
  waba_id TEXT,

  -- Manual review audit
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT payment_receipts_status_valid
    CHECK (status IN (
      'processing', 'approved', 'pending_review', 'duplicate',
      'suspect_fake', 'rejected', 'error'
    )),
  CONSTRAINT payment_receipts_image_sha256_format
    CHECK (image_sha256 IS NULL OR image_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT payment_receipts_file_size_nonnegative
    CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
  CONSTRAINT payment_receipts_amount_nonnegative
    CHECK (amount IS NULL OR amount >= 0),
  CONSTRAINT payment_receipts_currency_iso
    CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  CONSTRAINT payment_receipts_confidence_range
    CHECK (confidence_score IS NULL OR (confidence_score >= 0 AND confidence_score <= 1)),
  CONSTRAINT payment_receipts_capi_attempts_nonnegative
    CHECK (capi_attempts >= 0),
  CONSTRAINT payment_receipts_operation_id_nonempty
    CHECK (operation_id IS NULL OR length(btrim(operation_id)) > 0),
  CONSTRAINT payment_receipts_capi_event_id_nonempty
    CHECK (capi_event_id IS NULL OR length(btrim(capi_event_id)) > 0)
);

COMMENT ON TABLE payment_receipts IS
  'Inbound WhatsApp payment receipts processed by AI + anti-fraud rules, '
  'plus their Meta Business Messaging CAPI delivery state.';
COMMENT ON COLUMN payment_receipts.message_id IS
  'FK to messages.id (UUID). The WhatsApp external id lives in messages.message_id (TEXT).';
COMMENT ON COLUMN payment_receipts.image_sha256 IS
  'SHA-256 of the original file bytes. NULL only for a duplicate audit row '
  'or a job that never obtained the file.';
COMMENT ON COLUMN payment_receipts.capi_response IS
  'Sanitized Meta response/error payload (never contains access tokens).';

-- ============================================================
-- 3. PAYMENT_RECEIPT_JOBS (persistent processing queue)
-- ============================================================
CREATE TABLE IF NOT EXISTS payment_receipt_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'process_receipt',
  dedupe_key TEXT NOT NULL,
  receipt_id UUID REFERENCES payment_receipts(id) ON DELETE SET NULL,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  -- Media metadata (media id / storage path / mime / ctwa_clid / waba id).
  -- Never contains provider tokens or secrets.
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 4,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  lease_owner TEXT,
  last_error TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT payment_receipt_jobs_kind_valid
    CHECK (kind IN ('process_receipt')),
  CONSTRAINT payment_receipt_jobs_status_valid
    CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  CONSTRAINT payment_receipt_jobs_attempts_valid
    CHECK (attempts >= 0 AND max_attempts > 0),
  CONSTRAINT payment_receipt_jobs_dedupe_unique
    UNIQUE (account_id, kind, dedupe_key)
);

COMMENT ON TABLE payment_receipt_jobs IS
  'Persistent recoverable job queue for receipt processing. Workers lease a '
  'row via claim_payment_receipt_job(s) with FOR UPDATE SKIP LOCKED.';

-- ============================================================
-- 4. INDEXES
-- ============================================================

-- One config per account: UNIQUE(account_id) already creates an index.
CREATE INDEX IF NOT EXISTS idx_meta_capi_configs_enabled
  ON meta_capi_configs(account_id)
  WHERE enabled = TRUE;

-- Tenant/listing indexes
CREATE INDEX IF NOT EXISTS idx_payment_receipts_account
  ON payment_receipts(account_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_account_created_at
  ON payment_receipts(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_account_status
  ON payment_receipts(account_id, status);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_conversation
  ON payment_receipts(conversation_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_contact
  ON payment_receipts(contact_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_message
  ON payment_receipts(message_id);

-- Idempotency: one receipt audit row per inbound message.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_receipts_account_message_unique
  ON payment_receipts(account_id, message_id)
  WHERE message_id IS NOT NULL;

-- Binary duplicate guard: one original receipt per file hash per account.
-- Duplicate audit rows intentionally store image_sha256 = NULL.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_receipts_account_image_sha
  ON payment_receipts(account_id, image_sha256)
  WHERE image_sha256 IS NOT NULL;

-- Operation-id dedup guard. States that block a new approval:
--   processing      — concurrent analysis in flight
--   approved        — already counted
--   pending_review  — human may approve it; must not approve another
--   suspect_fake    — blocks automatic processing until reviewed
-- Rejected/error/duplicate rows do not reserve the operation id.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_receipts_account_operation_active
  ON payment_receipts(account_id, operation_id)
  WHERE operation_id IS NOT NULL
    AND operation_id <> ''
    AND status IN ('processing', 'approved', 'pending_review', 'suspect_fake');

CREATE INDEX IF NOT EXISTS idx_payment_receipts_account_operation
  ON payment_receipts(account_id, operation_id)
  WHERE operation_id IS NOT NULL;

-- CAPI outbox recovery: approved, unsent, retryable rows that are due.
CREATE INDEX IF NOT EXISTS idx_payment_receipts_capi_pending
  ON payment_receipts(capi_next_attempt_at)
  WHERE status = 'approved'
    AND capi_sent = FALSE
    AND capi_permanent_error = FALSE;

CREATE INDEX IF NOT EXISTS idx_payment_receipts_capi_unsent
  ON payment_receipts(account_id, capi_sent, status);

-- Interrupted AI processing visibility/recovery.
CREATE INDEX IF NOT EXISTS idx_payment_receipts_processing
  ON payment_receipts(account_id, updated_at)
  WHERE status = 'processing';

-- Job queue indexes
CREATE INDEX IF NOT EXISTS idx_payment_receipt_jobs_due
  ON payment_receipt_jobs(status, available_at)
  WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS idx_payment_receipt_jobs_account_status
  ON payment_receipt_jobs(account_id, status);
CREATE INDEX IF NOT EXISTS idx_payment_receipt_jobs_receipt
  ON payment_receipt_jobs(receipt_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipt_jobs_lease
  ON payment_receipt_jobs(locked_until)
  WHERE status = 'running';

-- ============================================================
-- 5. TRIGGERS — updated_at + tenant integrity / immutability
-- ============================================================

DROP TRIGGER IF EXISTS set_updated_at ON meta_capi_configs;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON meta_capi_configs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at ON payment_receipts;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON payment_receipts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at ON payment_receipt_jobs;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON payment_receipt_jobs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- account_id is immutable and related rows must belong to the same account.
-- This is belt-and-braces on top of RLS and service-role scoping.
CREATE OR REPLACE FUNCTION public.enforce_meta_capi_config_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'meta_capi_configs.account_id is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_meta_capi_config_integrity() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_meta_capi_config_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_meta_capi_config_integrity ON meta_capi_configs;
CREATE TRIGGER enforce_meta_capi_config_integrity
  BEFORE UPDATE ON meta_capi_configs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_meta_capi_config_integrity();

CREATE OR REPLACE FUNCTION public.enforce_payment_receipt_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
      RAISE EXCEPTION 'payment_receipts.account_id is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.capi_event_id IS NOT NULL
       AND NEW.capi_event_id IS DISTINCT FROM OLD.capi_event_id THEN
      RAISE EXCEPTION 'payment_receipts.capi_event_id is immutable once set'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.capi_sent = TRUE AND NEW.capi_sent = FALSE THEN
      RAISE EXCEPTION 'payment_receipts.capi_sent cannot be reset to false'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipts.conversation_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipts.contact_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.message_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = NEW.message_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipts.message_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
     OR NEW.message_id IS DISTINCT FROM OLD.message_id
  THEN
    IF NOT EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipts.conversation_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipts.contact_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.message_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = NEW.message_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipts.message_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_payment_receipt_integrity() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_payment_receipt_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_payment_receipt_integrity ON payment_receipts;
CREATE TRIGGER enforce_payment_receipt_integrity
  BEFORE INSERT OR UPDATE ON payment_receipts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_receipt_integrity();

CREATE OR REPLACE FUNCTION public.enforce_payment_receipt_job_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'payment_receipt_jobs.account_id is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipt_jobs.conversation_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipt_jobs.contact_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.receipt_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM payment_receipts r
      WHERE r.id = NEW.receipt_id AND r.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipt_jobs.receipt_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
     OR NEW.message_id IS DISTINCT FROM OLD.message_id
     OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
  THEN
    IF NOT EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipt_jobs.conversation_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipt_jobs.contact_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.receipt_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM payment_receipts r
      WHERE r.id = NEW.receipt_id AND r.account_id = NEW.account_id
    ) THEN
      RAISE EXCEPTION 'payment_receipt_jobs.receipt_id does not belong to account'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_payment_receipt_job_integrity() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_payment_receipt_job_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_payment_receipt_job_integrity ON payment_receipt_jobs;
CREATE TRIGGER enforce_payment_receipt_job_integrity
  BEFORE INSERT OR UPDATE ON payment_receipt_jobs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_receipt_job_integrity();

-- ============================================================
-- 6. ATOMIC HELPERS (SECURITY DEFINER, service_role only)
-- ============================================================

-- Reserve one platform-key AI call. Locks the config row FOR UPDATE,
-- rolls the monthly period over if needed, and increments atomically.
-- BYOK calls must NOT call this function.
CREATE OR REPLACE FUNCTION public.reserve_receipt_quota(
  p_account_id UUID,
  p_now TIMESTAMPTZ DEFAULT NOW()
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_config meta_capi_configs%ROWTYPE;
  v_period_end TIMESTAMPTZ;
  v_used INTEGER;
  v_reset_at TIMESTAMPTZ;
BEGIN
  IF p_account_id IS NULL THEN
    RAISE EXCEPTION 'account_id is required' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO v_config
  FROM meta_capi_configs
  WHERE account_id = p_account_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'reserved', FALSE,
      'reason', 'not_configured'
    );
  END IF;

  v_period_end :=
    (date_trunc('month', p_now AT TIME ZONE 'UTC') + INTERVAL '1 month')
    AT TIME ZONE 'UTC';

  IF v_config.quota_reset_at IS NULL OR p_now >= v_config.quota_reset_at THEN
    UPDATE meta_capi_configs
    SET receipts_used_this_month = 0,
        quota_reset_at = v_period_end,
        updated_at = NOW()
    WHERE account_id = p_account_id;
    v_config.receipts_used_this_month := 0;
    v_config.quota_reset_at := v_period_end;
  END IF;

  IF v_config.monthly_receipt_limit <= 0
     OR v_config.receipts_used_this_month >= v_config.monthly_receipt_limit
  THEN
    RETURN jsonb_build_object(
      'reserved', FALSE,
      'reason', 'quota_exceeded',
      'used', v_config.receipts_used_this_month,
      'limit', v_config.monthly_receipt_limit,
      'reset_at', v_config.quota_reset_at
    );
  END IF;

  UPDATE meta_capi_configs
  SET receipts_used_this_month = receipts_used_this_month + 1,
      updated_at = NOW()
  WHERE account_id = p_account_id
  RETURNING receipts_used_this_month, quota_reset_at
    INTO v_used, v_reset_at;

  RETURN jsonb_build_object(
    'reserved', TRUE,
    'used', v_used,
    'limit', v_config.monthly_receipt_limit,
    'reset_at', v_reset_at
  );
END;
$$;

ALTER FUNCTION public.reserve_receipt_quota(UUID, TIMESTAMPTZ) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reserve_receipt_quota(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_receipt_quota(UUID, TIMESTAMPTZ) TO service_role;

-- Lease one specific job (used by the webhook kick) or a batch of due
-- jobs. Running rows whose lease expired are reclaimable.
CREATE OR REPLACE FUNCTION public.claim_payment_receipt_job(
  p_job_id UUID,
  p_lease_seconds INTEGER,
  p_worker_id TEXT
) RETURNS SETOF payment_receipt_jobs
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE payment_receipt_jobs
  SET status = 'running',
      attempts = attempts + 1,
      locked_at = NOW(),
      locked_until = NOW() + make_interval(secs => LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 1), 3600)),
      lease_owner = NULLIF(btrim(COALESCE(p_worker_id, '')), ''),
      updated_at = NOW()
  WHERE id = p_job_id
    AND attempts < max_attempts
    AND (
      (status = 'pending' AND available_at <= NOW())
      OR (
        status = 'running'
        AND (locked_until IS NULL OR locked_until <= NOW())
      )
    )
  RETURNING *;
$$;

ALTER FUNCTION public.claim_payment_receipt_job(UUID, INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_payment_receipt_job(UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_payment_receipt_job(UUID, INTEGER, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_payment_receipt_jobs(
  p_limit INTEGER,
  p_lease_seconds INTEGER,
  p_worker_id TEXT
) RETURNS SETOF payment_receipt_jobs
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE payment_receipt_jobs j
  SET status = 'running',
      attempts = j.attempts + 1,
      locked_at = NOW(),
      locked_until = NOW() + make_interval(secs => LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 1), 3600)),
      lease_owner = NULLIF(btrim(COALESCE(p_worker_id, '')), ''),
      updated_at = NOW()
  WHERE j.id IN (
    SELECT c.id
    FROM payment_receipt_jobs c
    WHERE c.attempts < c.max_attempts
      AND (
        (c.status = 'pending' AND c.available_at <= NOW())
        OR (
          c.status = 'running'
          AND (c.locked_until IS NULL OR c.locked_until <= NOW())
        )
      )
    ORDER BY c.available_at ASC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 200)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING j.*;
$$;

ALTER FUNCTION public.claim_payment_receipt_jobs(INTEGER, INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_payment_receipt_jobs(INTEGER, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_payment_receipt_jobs(INTEGER, INTEGER, TEXT) TO service_role;

-- Mark stale running jobs that already exhausted max_attempts as failed
-- so they do not stay visually leased forever.
CREATE OR REPLACE FUNCTION public.reap_exhausted_payment_receipt_jobs()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE payment_receipt_jobs
  SET status = 'failed',
      locked_at = NULL,
      locked_until = NULL,
      lease_owner = NULL,
      last_error = COALESCE(last_error, 'lease_expired_max_attempts'),
      updated_at = NOW()
  WHERE status = 'running'
    AND attempts >= max_attempts
    AND (locked_until IS NULL OR locked_until <= NOW());
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

ALTER FUNCTION public.reap_exhausted_payment_receipt_jobs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reap_exhausted_payment_receipt_jobs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reap_exhausted_payment_receipt_jobs() TO service_role;

-- Lease one approved receipt for CAPI delivery. Attempts cap (8) lives
-- here too so an interrupted send cannot loop forever.
CREATE OR REPLACE FUNCTION public.claim_receipt_for_capi(
  p_receipt_id UUID,
  p_lease_seconds INTEGER DEFAULT 60
) RETURNS SETOF payment_receipts
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE payment_receipts
  SET capi_attempts = capi_attempts + 1,
      capi_locked_until = NOW() + make_interval(secs => LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 1), 3600)),
      updated_at = NOW()
  WHERE id = p_receipt_id
    AND status = 'approved'
    AND capi_sent = FALSE
    AND capi_permanent_error = FALSE
    AND capi_attempts < 8
    AND (capi_locked_until IS NULL OR capi_locked_until <= NOW())
  RETURNING *;
$$;

ALTER FUNCTION public.claim_receipt_for_capi(UUID, INTEGER) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_receipt_for_capi(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_receipt_for_capi(UUID, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_due_capi_receipts(
  p_limit INTEGER DEFAULT 20,
  p_lease_seconds INTEGER DEFAULT 60
) RETURNS SETOF payment_receipts
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE payment_receipts r
  SET capi_attempts = r.capi_attempts + 1,
      capi_locked_until = NOW() + make_interval(secs => LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 1), 3600)),
      updated_at = NOW()
  WHERE r.id IN (
    SELECT c.id
    FROM payment_receipts c
    WHERE c.status = 'approved'
      AND c.capi_sent = FALSE
      AND c.capi_permanent_error = FALSE
      AND c.capi_attempts < 8
      AND (c.capi_locked_until IS NULL OR c.capi_locked_until <= NOW())
      AND (c.capi_next_attempt_at IS NULL OR c.capi_next_attempt_at <= NOW())
    ORDER BY c.capi_next_attempt_at ASC NULLS FIRST, c.created_at ASC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 200)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING r.*;
$$;

ALTER FUNCTION public.claim_due_capi_receipts(INTEGER, INTEGER) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_due_capi_receipts(INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_capi_receipts(INTEGER, INTEGER) TO service_role;

-- ============================================================
-- 7. ROW LEVEL SECURITY
-- ============================================================
ALTER TABLE meta_capi_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_receipt_jobs ENABLE ROW LEVEL SECURITY;

-- meta_capi_configs: admins/owners can see non-secret columns via
-- column grants below. Writes go through the server API (service role),
-- but policies are still expressed for defense in depth.
DROP POLICY IF EXISTS meta_capi_configs_select ON meta_capi_configs;
DROP POLICY IF EXISTS meta_capi_configs_insert ON meta_capi_configs;
DROP POLICY IF EXISTS meta_capi_configs_update ON meta_capi_configs;
DROP POLICY IF EXISTS meta_capi_configs_delete ON meta_capi_configs;
CREATE POLICY meta_capi_configs_select ON meta_capi_configs
  FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY meta_capi_configs_insert ON meta_capi_configs
  FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY meta_capi_configs_update ON meta_capi_configs
  FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY meta_capi_configs_delete ON meta_capi_configs
  FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

-- payment_receipts: any account member (viewer included) can read;
-- writes are service-role-only (processing + review API), so no
-- INSERT/UPDATE/DELETE policy is exposed to authenticated clients.
DROP POLICY IF EXISTS payment_receipts_select ON payment_receipts;
CREATE POLICY payment_receipts_select ON payment_receipts
  FOR SELECT TO authenticated
  USING (is_account_member(account_id));

-- payment_receipt_jobs: service-role only. No authenticated policies.

-- ============================================================
-- 8. EXPLICIT API GRANTS
--
-- Migration 064's ALTER DEFAULT PRIVILEGES would otherwise grant
-- SELECT/INSERT/UPDATE/DELETE on these new tables to authenticated.
-- Lock them down explicitly, especially the encrypted token columns.
-- ============================================================
REVOKE ALL ON TABLE meta_capi_configs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE payment_receipts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE payment_receipt_jobs FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id,
  account_id,
  enabled,
  dataset_id,
  test_event_code,
  default_currency,
  approval_mode,
  allowed_aliases,
  max_receipt_age_hours,
  min_confidence_score,
  ai_provider,
  ai_model,
  plan_tier,
  monthly_receipt_limit,
  receipts_used_this_month,
  quota_reset_at,
  created_at,
  updated_at
) ON meta_capi_configs TO authenticated;

-- Non-secret receipt rows for members (RLS filters by account).
GRANT SELECT ON payment_receipts TO authenticated;

GRANT ALL ON TABLE meta_capi_configs TO service_role;
GRANT ALL ON TABLE payment_receipts TO service_role;
GRANT ALL ON TABLE payment_receipt_jobs TO service_role;

-- ============================================================
-- 9. KEEP redeem_invitation ACCOUNT-DATA GUARD UP TO DATE
--
-- The invite-redemption RPC deletes the caller's old personal
-- account when it has no domain data. Include the three new
-- account-scoped tables so a configured integration or receipt
-- history can never be cascade-deleted silently by joining an
-- account via invitation.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM meta_capi_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM payment_receipts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM payment_receipt_jobs WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
