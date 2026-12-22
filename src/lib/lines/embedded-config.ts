import { metaApiVersion } from "@/lib/whatsapp/meta-version";
import type { EmbeddedConfigResponse } from "./types";

function envValue(name: string): string {
  return (process.env[name] ?? "").trim();
}

/** Server-only list of app secrets configured for webhook signature checks. */
export function getMetaAppSecrets(): string[] {
  return envValue("META_APP_SECRET")
    .split(",")
    .map((secret) => secret.trim())
    .filter(Boolean);
}

/**
 * Secret used for the Embedded Signup code exchange. Prefers the explicit
 * `META_EMBEDDED_APP_SECRET`, then falls back to `META_APP_SECRET` only
 * when it holds a single secret (with several apps the match would be
 * ambiguous).
 */
export function resolveEmbeddedAppSecret(): string | null {
  const explicit = envValue("META_EMBEDDED_APP_SECRET");
  if (explicit) return explicit;
  const secrets = getMetaAppSecrets();
  return secrets.length === 1 ? secrets[0] : null;
}

export function getEmbeddedConfig(): EmbeddedConfigResponse & {
  secretConfigured: boolean;
} {
  const appId =
    envValue("NEXT_PUBLIC_META_APP_ID") || envValue("META_APP_ID") || null;
  const configId = envValue("NEXT_PUBLIC_META_CONFIG_ID") || null;
  const secretConfigured = Boolean(resolveEmbeddedAppSecret());

  const missing: string[] = [];
  if (!appId) missing.push("app_id");
  if (!configId) missing.push("config_id");
  if (!secretConfigured) missing.push("app_secret");

  return {
    enabled: missing.length === 0,
    appId,
    configId,
    graphVersion: metaApiVersion(),
    missing,
    secretConfigured,
  };
}
