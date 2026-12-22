import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(process.cwd(), "supabase", "migrations", "073_multiline_whatsapp.sql"),
  "utf8",
);

describe("migration 073_multiline_whatsapp", () => {
  it("adds line metadata and connection origin idempotently", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS alias TEXT");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS connection_origin TEXT NOT NULL DEFAULT 'manual'");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS quality_rating TEXT");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS messaging_limit TEXT");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ");
    expect(sql).toContain("whatsapp_config_connection_origin_check");
  });

  it("allows many lines per account while keeping a global phone_number_id claim", () => {
    expect(sql).toContain(
      "ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_account_id_key",
    );
    expect(sql).not.toMatch(/DROP CONSTRAINT[^;]*phone_number_id/i);
  });

  it("binds conversations and messages to their line and replaces account-wide conversation uniqueness", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS line_id UUID REFERENCES whatsapp_config(id) ON DELETE SET NULL");
    expect(sql).toContain("DROP INDEX IF EXISTS idx_conversations_account_contact");
    expect(sql).toContain("idx_conversations_account_contact_line");
    expect(sql).toContain("idx_conversations_account_contact_no_line");
    expect(sql).toContain("idx_conversations_account_line");
    expect(sql).toContain("idx_messages_line_id");
  });

  it("adds the per-line activity aggregation function with locked-down grants", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.line_activity_stats");
    expect(sql).toContain("public.is_account_member(p_account_id)");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.line_activity_stats(UUID) FROM anon");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.line_activity_stats(UUID) TO authenticated, service_role");
  });

  it("is non-destructive (no DROP TABLE / DROP COLUMN / DELETE)", () => {
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bDROP\s+COLUMN\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
  });
});
