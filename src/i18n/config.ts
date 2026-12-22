export const SUPPORTED_LOCALES = ['es', 'en', 'pt', 'ko'] as const;

export type AppLocale = (typeof SUPPORTED_LOCALES)[number];

/** Spanish is the global default whenever no valid preference exists. */
export const DEFAULT_LOCALE: AppLocale = 'es';

/**
 * Resolve the app locale from the build-time `NEXT_PUBLIC_APP_LOCALE`
 * value. Missing, blank, invalid or unsupported values always fall back
 * to Spanish; explicit supported values (en, pt, ko) are respected.
 */
export function resolveAppLocale(value: string | null | undefined): AppLocale {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return (SUPPORTED_LOCALES as readonly string[]).includes(normalized)
    ? (normalized as AppLocale)
    : DEFAULT_LOCALE;
}
