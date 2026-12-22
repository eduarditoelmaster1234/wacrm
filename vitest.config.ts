import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: { "@app-messages": new URL("./messages/en.json", import.meta.url).pathname },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Dummy secrets — encryption.ts / webhook-signature.ts read these
    // at module load. Tests never hit a real Meta/Supabase service, so
    // any 32-byte hex / non-empty string will do; keep them lexically
    // identical to the CI build env so behaviour matches.
    env: {
      ENCRYPTION_KEY:
        "0000000000000000000000000000000000000000000000000000000000000000",
      META_APP_SECRET: "test-meta-app-secret",
      ANTHROPIC_API_KEY: "test-anthropic-key",
      // Explicit test-only locale so existing assertions use the English
      // fixture catalogue; the application default/fallback is Spanish (es)
      // regardless of this value (see src/i18n/config.ts).
      NEXT_PUBLIC_APP_LOCALE: "en",
    },
    clearMocks: true,
  },
});
