-- ============================================================
-- 073_multiline_whatsapp
--
-- Evolves `whatsapp_config` from "one line per account" to
-- "many lines per account" without creating a parallel table or
-- touching any existing connection data.
--
-- Design:
--   * Each `whatsapp_config` row becomes one WhatsApp line.
--   * `conversations.line_id` / `messages.line_id` bind CRM history
--     to the line that originated (or sent) it. Existing rows are
--     backfilled to the account's original single line.
--   * The global UNIQUE(phone_number_id) from migration 013 stays:
--     one Meta phone number belongs to exactly one line/account.
--   * UNIQUE(account_id) from migration 017 is removed so an account
--     can hold 20, 50 or more lines.
--   * The one-conversation-per-(account, contact) index is replaced
--     by per-line uniqueness so conversations from different lines
--     are never mixed.
--   * Archiving is logical (`is_archived` + `archived_at`); nothing
--     is deleted and history stays readable.
--
-- Idempotent: safe to run more than once.
-- Non-destructive: no columns or tables are dropped.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Line metadata, connection origin and Meta sync cache
-- ------------------------------------------------------------
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS alias TEXT,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS connection_origin TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS business_portfolio_id TEXT,
  ADD COLUMN IF NOT EXISTS business_portfolio_name TEXT,
  ADD COLUMN IF NOT EXISTS display_phone_number TEXT,
  ADD COLUMN IF NOT EXISTS verified_name TEXT,
  ADD COLUMN IF NOT EXISTS quality_rating TEXT,
  ADD COLUMN IF NOT EXISTS messaging_limit TEXT,
  ADD COLUMN IF NOT EXISTS meta_status TEXT,
  ADD COLUMN IF NOT EXISTS meta_name_status TEXT,
  ADD COLUMN IF NOT EXISTS meta_code_verification_status TEXT,
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_sync_error TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_connection_origin_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_connection_origin_check
      CHECK (connection_origin IN ('manual', 'embedded_signup'));
  END IF;
END $$;

-- Existing rows are manual connections.
UPDATE whatsapp_config
SET connection_origin = 'manual'
WHERE connection_origin IS NULL;

-- ------------------------------------------------------------
-- 2. Allow many lines per account
--
-- Keep UNIQUE(phone_number_id) (migration 013): a Meta phone number
-- can only be claimed by one line, hence by one account.
-- ------------------------------------------------------------
ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_account_id_key;

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_account_created
  ON whatsapp_config (account_id, created_at);

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_account_active
  ON whatsapp_config (account_id, created_at)
  WHERE is_archived = FALSE;

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_account_archived
  ON whatsapp_config (account_id, is_archived);

-- ------------------------------------------------------------
-- 3. Bind conversations and messages to their line
--
-- ON DELETE SET NULL preserves history if a line row is ever removed.
-- Normal operation archives lines instead of deleting them.
-- ------------------------------------------------------------
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS line_id UUID REFERENCES whatsapp_config(id) ON DELETE SET NULL;

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS line_id UUID REFERENCES whatsapp_config(id) ON DELETE SET NULL;

-- Backfill existing history to the account's original line (pre-073
-- there was at most one row per account). Accounts without a line stay
-- NULL and keep working through the legacy fallback path.
UPDATE conversations c
SET line_id = w.id
FROM (
  SELECT DISTINCT ON (account_id) id, account_id
  FROM whatsapp_config
  ORDER BY account_id, created_at ASC, id ASC
) w
WHERE c.account_id = w.account_id
  AND c.line_id IS NULL;

UPDATE messages m
SET line_id = c.line_id
FROM conversations c
WHERE m.conversation_id = c.id
  AND m.line_id IS NULL
  AND c.line_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_account_line
  ON conversations (account_id, line_id);

CREATE INDEX IF NOT EXISTS idx_messages_line_id
  ON messages (line_id);

-- Replace the account-wide conversation uniqueness with per-line
-- uniqueness. Two branches of `WHERE` keep both cases enforce-able:
-- real lines use (account, contact, line); legacy rows without a line
-- keep the old (account, contact) invariant.
DROP INDEX IF EXISTS idx_conversations_account_contact;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_account_contact_line
  ON conversations (account_id, contact_id, line_id)
  WHERE line_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_account_contact_no_line
  ON conversations (account_id, contact_id)
  WHERE line_id IS NULL;

-- ------------------------------------------------------------
-- 4. Per-line activity aggregation
--
-- One query for the whole Lines screen instead of N+1 queries.
-- SECURITY INVOKER: RLS on conversations stays in force; the explicit
-- membership check also rejects a foreign account id.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.line_activity_stats(p_account_id UUID)
RETURNS TABLE (
  line_id UUID,
  conversation_count BIGINT,
  last_message_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT c.line_id,
         COUNT(*)::BIGINT AS conversation_count,
         MAX(c.last_message_at) AS last_message_at
  FROM conversations c
  WHERE c.account_id = p_account_id
    AND c.line_id IS NOT NULL
    AND public.is_account_member(p_account_id)
  GROUP BY c.line_id;
$$;

REVOKE ALL ON FUNCTION public.line_activity_stats(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.line_activity_stats(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.line_activity_stats(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5. Keep the existing "settings-class" RLS intact
--
-- Migration 067 already revoked direct INSERT/UPDATE from
-- authenticated on whatsapp_config (only mirror_inbound_media is
-- writable); the new columns are therefore server-managed through the
-- authenticated API routes as well. SELECT policies from 017 still
-- scope every member to their own account.
-- ------------------------------------------------------------
