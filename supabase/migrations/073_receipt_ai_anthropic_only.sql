-- ============================================================
-- 073_receipt_ai_anthropic_only.sql
--
-- Anthropic is now the only supported receipt-reader AI provider.
--
-- 1. Pause any active reader row that does not already hold a valid
--    Anthropic provider + encrypted key, so legacy rows never appear
--    active after the provider set shrinks.
-- 2. Normalize legacy provider/model identifiers to NULL while keeping
--    the encrypted key column untouched (it may belong to another
--    provider and must never be reused as an Anthropic credential).
--    Users will be prompted for a new Anthropic API Key.
-- 3. Tighten the CHECK constraint so future writes can only store
--    'anthropic' or NULL.
--
-- No rows are deleted, no encrypted secrets are removed, and the
-- migration is safe to re-run.
-- ============================================================

UPDATE public.meta_capi_configs
SET enabled = FALSE
WHERE enabled = TRUE
  AND (
    ai_provider IS DISTINCT FROM 'anthropic'
    OR ai_api_key_encrypted IS NULL
  );

UPDATE public.meta_capi_configs
SET ai_provider = NULL,
    ai_model = NULL
WHERE ai_provider IS NOT NULL
  AND ai_provider <> 'anthropic';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'meta_capi_configs_ai_provider_valid'
      AND conrelid = 'public.meta_capi_configs'::regclass
  ) THEN
    ALTER TABLE public.meta_capi_configs
      DROP CONSTRAINT meta_capi_configs_ai_provider_valid;
  END IF;

  ALTER TABLE public.meta_capi_configs
    ADD CONSTRAINT meta_capi_configs_ai_provider_valid
    CHECK (
      ai_provider IS NULL
      OR ai_provider = 'anthropic'
    );
END;
$$;
