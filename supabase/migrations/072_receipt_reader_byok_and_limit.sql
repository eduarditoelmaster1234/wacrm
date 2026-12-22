-- ============================================================
-- 072_receipt_reader_byok_and_limit.sql
--
-- 1. Raise the receipt-reader monthly limit to 5,000 for new and
--    existing accounts still on the previous 50 default.
-- 2. Remove the platform-owned AI provider option:
--    - platform_default rows become unconfigured (ai_provider NULL)
--    - active rows without a valid BYOK provider + stored key are paused
--    - future rows cannot store platform_default or more providers
--
-- Existing API keys, Meta credentials, receipts and unrelated settings
-- are preserved. Idempotent: safe to re-run.
-- ============================================================

-- 1. Monthly receipt limit -------------------------------------------------
ALTER TABLE public.meta_capi_configs
  ALTER COLUMN monthly_receipt_limit SET DEFAULT 5000;

-- Only accounts still holding the old default value are updated; any
-- customized limit (other than 50) is left untouched.
UPDATE public.meta_capi_configs
SET monthly_receipt_limit = 5000
WHERE monthly_receipt_limit = 50;

-- 2. Remove the platform_default AI provider ------------------------------
ALTER TABLE public.meta_capi_configs
  ALTER COLUMN ai_provider DROP NOT NULL;

ALTER TABLE public.meta_capi_configs
  ALTER COLUMN ai_provider DROP DEFAULT;

UPDATE public.meta_capi_configs
SET ai_provider = NULL
WHERE ai_provider = 'platform_default';

-- The reader cannot stay active without a valid own provider + key.
UPDATE public.meta_capi_configs
SET enabled = FALSE
WHERE enabled = TRUE
  AND (
    ai_provider IS NULL
    OR ai_provider NOT IN ('gemini', 'anthropic', 'openai')
    OR ai_api_key_encrypted IS NULL
  );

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
      OR ai_provider IN ('gemini', 'anthropic', 'openai')
    );
END;
$$;
