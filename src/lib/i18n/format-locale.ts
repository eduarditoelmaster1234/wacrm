import { resolveAppLocale } from "@/i18n/config";

// The locale numbers and money are written in. The app language is fixed at
// build time (NEXT_PUBLIC_APP_LOCALE); formatting with the runtime default
// instead showed "R$2,500" in a Portuguese build and could differ between
// server and browser (hydration mismatch). Unset/invalid falls back to Spanish.
const BY_APP_LOCALE = {
  pt: "pt-BR",
  en: "en-US",
  es: "es",
  ko: "ko-KR",
} as const;

export const APP_FORMAT_LOCALE: string =
  BY_APP_LOCALE[resolveAppLocale(process.env.NEXT_PUBLIC_APP_LOCALE)];
