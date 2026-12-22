# Payment receipts reader + Meta Pixel / Conversions API (Business Messaging)

## Where to configure it

- **AI receipt reader** (`/agents`): activation switch, monthly usage, one of
  three BYOK providers (Gemini, Anthropic, OpenAI), model and encrypted API
  key. Every account must configure its own API Key; the removed
  platform-owned option is never selectable or processed. The configuration
  is saved through `PUT /api/payments/capi-config` using only the AI/reader
  fields.
- **Meta Pixel + Conversions API** (`/settings?tab=receipts`): three guided
  steps (Pixel/dataset ID → Conversions API access token → real connection
  test), plus approval and anti-fraud rules. Credentials stay server-side and
  are never returned to the browser.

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

## Meta CAPI (WhatsApp Business Messaging) and Pixel ID

- Endpoint: `POST https://graph.facebook.com/{version}/{dataset_id}/events`
  using WACRM's `metaApiVersion()` / `metaApiBase()` helpers.
- Required app permissions: `whatsapp_business_management`,
  `whatsapp_business_manage_events`, plus Meta's Marketing API Access Tier.
- In Meta, the Pixel ID and the dataset ID are the same numeric identifier for
  the Events Manager dataset. WACRM stores it in `dataset_id` and labels it
  "Pixel ID (Dataset)" in the UI. `GET /{WABA_ID}/dataset` checks that the
  dataset belongs to the account's WhatsApp Business Account.
- WACRM sends the `Purchase` event from the server through CAPI, because
  WhatsApp receipt conversions do not happen in a customer-facing browser
  session. There is no browser Pixel snippet or client-side conversion event
  in this repository; the settings screen does not claim one is active.
- Deduplication: every approved receipt gets one immutable
  `capi_event_id` (`wacrm:receipt:<receipt id>`) and a stable
  `capi_event_time`. Retries reuse both, so Meta can deduplicate any retried
  `Purchase` event. A future browser Pixel sending the same event, if added on
  a web surface, must use the same `event_id` and `event_name`.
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

- Supported providers: `gemini`, `anthropic`, `openai` with the account's own
  API key encrypted using the existing `encryption.ts` helper. There is no
  platform-owned fallback key; server env keys are not used.
- Default model IDs are centralized in `src/lib/payments/receipt-ai-models.ts`:
  Gemini `gemini-helium`, Anthropic `claude-haiku-5-5`, OpenAI `gpt-6-luna`.
  The backend always resolves the recommended model for the selected provider;
  stored/custom `ai_model` values are legacy and ignored, and the UI shows the
  model read-only. Clients cannot send `ai_model` to the config API.
  No SQL migration is needed for legacy model values.
- Legacy platform-provider rows are treated as unconfigured (`ai_provider`
  NULL after migration 072) and never processed with a server key. The user
  must select Gemini, Anthropic or OpenAI and save an API key; the reader is
  never active automatically without one.
- Monthly limit: **5,000 receipts per month** for every account (`DEFAULT_MONTHLY_RECEIPT_LIMIT`
  and migration 072). The quota is reserved atomically via
  `reserve_receipt_quota()` (`FOR UPDATE`) immediately before a provider call
  for all accounts, including BYOK. Preflight errors (invalid file, missing
  key/config, quota exhausted) do not consume quota. Once a provider call is
  attempted (including timeout or a response that later fails schema
  validation), the call counts against the monthly quota. Monthly reset logic
  is unchanged.
- Image/PDF text is treated as untrusted data; the system prompt forbids
  following embedded instructions. Responses are validated with a strict Zod
  schema; malformed shapes produce a controlled error.

## Environment

- Optional timeout: `PAYMENTS_AI_TIMEOUT_MS` (default 30000).
- Recovery cron: `AUTOMATION_CRON_SECRET` and schedule a pinger for
  `GET /api/payments/cron`.
- Existing `ENCRYPTION_KEYS` / `ENCRYPTION_KEY` covers the encrypted columns;
  `scripts/reencrypt-secrets.mts` rotates them too.

## Manual configuration still required

1. Apply `supabase/migrations/071_payment_receipts_and_capi.sql` and
   `supabase/migrations/072_receipt_reader_byok_and_limit.sql`.
2. Configure a Meta app with the permissions above, a Business Messaging
   Dataset (Pixel ID), and an access token; save them from
   `/settings?tab=receipts` (or `PUT /api/payments/capi-config`, encrypted at
   rest) and use the connection test backed by
   `POST /api/payments/capi-config/test`.
3. Configure allowed receiver aliases/CBU/CVU, approval mode, currency and a
   BYOK AI provider/model/key in the UI (plan limits via the config API).
4. Each account configures its own AI provider API Key under `/agents`.
5. Schedule the protected `/api/payments/cron` endpoint.
