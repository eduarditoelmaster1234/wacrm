# Multi-line WhatsApp architecture (20+ numbers per account)

## Model

`whatsapp_config` is the per-line entity. Before migration 073 there was
exactly one row per WACRM account (`UNIQUE(account_id)`); migration 073
drops that constraint, keeps `UNIQUE(phone_number_id)` (one Meta number can
only be claimed once on the instance), and adds line metadata:

- identity: `alias`, `phone_number_id`, `waba_id`, cached
  `display_phone_number` / `verified_name`
- origin: `connection_origin` (`manual` | `embedded_signup`), optional
  `business_portfolio_id` / `business_portfolio_name`
- connection state: existing `status`, `registered_at`,
  `subscribed_apps_at`, `last_registration_error`, plus archived fields
  (`is_archived`, `archived_at`)
- Meta observability: `quality_rating`, `messaging_limit`, `meta_status`,
  `meta_name_status`, `meta_code_verification_status`, `last_synced_at`,
  `last_sync_error`
- credentials stay encrypted in `access_token` / `verify_token` using the
  existing AES-256-GCM keyring (`ENCRYPTION_KEY` / `ENCRYPTION_KEYS`)

`conversations.line_id` and `messages.line_id` reference the originating
line. Existing history is backfilled to each account's original row.
Conversation uniqueness becomes per line:
`(account_id, contact_id, line_id)` while `line_id IS NULL` retains the old
`(account_id, contact_id)` uniqueness. Contacts remain account-level.

Sending resolves credentials from the conversation's line first, then falls
back to the account's default active line (oldest connected, non-archived).
Webhook deliveries are routed by Meta's `phone_number_id` to the exact line
row and stamped on new conversations/messages. Multi-WABA and multi-Meta-App
support from `docs/multi-waba.md` is unchanged: app-secret binding remains a
per-line check on the matched line.

## Migration order and rollback

1. Apply `supabase/migrations/073_multiline_whatsapp.sql` (idempotent,
   non-destructive).
2. Deploy the application.
3. Existing connections keep working with the same row id; no re-entry of
   credentials or tokens is required.

Rollback guidance: if the application must be rolled back before migration
073 is reverted, restore the previous deployment while leaving 073 applied
(the old code still works with one line; the dropped `UNIQUE(account_id)` is
not required by old code). If the schema itself must be reverted, do it only
after confirming at most one non-archived row per account:

```sql
-- Verify no account has multiple lines before restoring the old constraint.
SELECT account_id, count(*) FROM whatsapp_config GROUP BY account_id HAVING count(*) > 1;
```

Then remove the new columns/function and recreate `UNIQUE(account_id)` and
`idx_conversations_account_contact` after ensuring no duplicate contacts
across lines exist. Never drop conversation/message rows to force rollback.
