# Payment receipts reader + Meta Conversions API (Business Messaging)

Backend implemented in Paso 2A. No UI changes are included.

## Flow

1. Inbound WhatsApp `image` / PDF `document` messages are persisted by the
   existing webhook (`after()`), then `receipt-intake.ts` creates a
   deduplicated row in `payment_receipt_jobs` if
   `meta_capi_configs.enabled = true`.
2. `processReceiptJob()` leases the job atomically
   (`claim_payment_receipt_job`), downloads the file from private storage
   (`chat-media`, account-scoped path) or Meta's official media API, validates
   size/MIME/magic bytes, computes SHA-256 and calls `processReceiptFile()`.
3. Duplicates (same SHA-256 or same `operation_id`), AI extraction
   (Gemini/Anthropic/OpenAI), strict Zod validation and the pure anti-fraud
   rules produce a receipt status: `approved`, `pending_review`,
   `duplicate`, `suspect_fake`, `rejected` or `error`.
4. Approved receipts get a stable `capi_event_id` and enter the persistent
   CAPI outbox on `payment_receipts` (`capi_next_attempt_at`,
   `capi_attempts`, `capi_locked_until`, `capi_permanent_error`, stable
   `capi_event_id`). Cron
   recovers due sends via `GET /api/payments/cron` (protected with
   `AUTOMATION_CRON_SECRET` + `x-cron-secret`, same convention as existing
   cron routes).

## Automatic approval is NOT bank verification

`approval_mode` defaults to `manual`. In `auto` mode, approval means the
receipt passed objective rules (valid amount/currency/date/operation id,
receiver matches a configured alias/CBU/CVU, confidence threshold) and the
vision model reported no relevant manipulation signals. It does **not**
confirm that a bank transfer settled. Visual flags absent is not proof of
authenticity.

## Meta CAPI (WhatsApp Business Messaging)

- Endpoint: `POST https://graph.facebook.com/{version}/{dataset_id}/events`
  using WACRM's `metaApiVersion()` / `metaApiBase()` helpers.
- Required app permissions: `whatsapp_business_management`,
  `whatsapp_business_manage_events`, plus Meta's Marketing API Access Tier.
- `dataset_id` is the Dataset associated with the WhatsApp Business Account
  (not a Pixel ID). `GET /{WABA_ID}/dataset` is used to check the association.
- `META_API_VERSION` defaults to WACRM's `v21.0` (minimum enforced for
  Business Messaging CAPI). Current Meta docs use `v27.0`; set
  `META_API_VERSION=v27.0` in the deployment when appropriate.
- Attribution: `ctwa_clid` captured from the inbound `referral` object
  (first-touch stored on the contact) is sent unhashed. Without it, the
  contact phone is normalized (digits only, no leading zeros, country code
  required) and SHA-256 hashed as `ph`, alongside
  `whatsapp_business_account_id`; no identifiers are invented.
- `test_event_code` is sent as the top-level `test_event_code` body field and
  success is only reported when Meta's response confirms `events_received >= 1`.
- Meta errors never revert an approval. Transient errors (network, timeout,
  5xx, rate limits) retry with backoff up to 8 attempts; auth/permission/
  validation errors are marked permanent and require manual `retry_capi`
  after fixing configuration.

## AI providers and keys

- Supported providers: `gemini`, `anthropic`, `openai` (BYOK key encrypted
  with the existing `encryption.ts` helper), or `platform_default` using
  server-side `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`
  (priority Gemini → Anthropic → OpenAI).
- Default model IDs (verified in provider docs at implementation time):
  Gemini `gemini-3.8-flash`, Anthropic `claude-haiku-5-5`, OpenAI
  `gpt-6-luna`. Override per account with `ai_model`.
- BYOK requires an explicit provider; it never consumes platform quota.
- Platform quota is reserved atomically via `reserve_receipt_quota()`
  (`FOR UPDATE`) only immediately before a provider call. Preflight errors
  (invalid file, missing key/config, quota exhausted) do not consume quota.
  Once a provider call is attempted (including timeout or a response that
  later fails schema validation), the call counts against the platform quota.
- Image/PDF text is treated as untrusted data; the system prompt forbids
  following embedded instructions. Responses are validated with a strict Zod
  schema; malformed shapes produce a controlled error.

## Environment

- Optional platform keys: `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY` (server-side only, never `NEXT_PUBLIC_*`).
- Optional timeout: `PAYMENTS_AI_TIMEOUT_MS` (default 30000).
- Recovery cron: `AUTOMATION_CRON_SECRET` and schedule a pinger for
  `GET /api/payments/cron`.
- Existing `ENCRYPTION_KEYS` / `ENCRYPTION_KEY` covers the new encrypted
  columns; `scripts/reencrypt-secrets.mts` now rotates them too.

## Manual configuration still required

1. Apply `supabase/migrations/071_payment_receipts_and_capi.sql`.
2. Configure a Meta app with the permissions above, a Business Messaging
   Dataset ID, and an access token; save them through
   `PUT /api/payments/capi-config` (encrypted at rest) and test with
   `POST /api/payments/capi-config/test`.
3. Configure allowed receiver aliases/CBU/CVU, approval mode, currency, AI
   provider/model/key, and plan limits per account.
4. Provision at least one platform AI key (unless every account uses BYOK).
5. Schedule the protected `/api/payments/cron` endpoint.
