import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, resolveAppLocale } from './config';

export default getRequestConfig(async () => {
  // Keep the runtime locale in sync with the build-time catalogue alias.
  // Missing/invalid values fall back to Spanish, never to English.
  let locale = resolveAppLocale(process.env.NEXT_PUBLIC_APP_LOCALE);

  let messages;
  try {
    messages = (await import(`../../messages/${locale}.json`)).default;
  } catch {
    // Keep locale and dictionary aligned: fall back to Spanish.
    locale = DEFAULT_LOCALE;
    messages = (await import('../../messages/es.json')).default;
  }

  return {
    locale,
    messages,
  };
});
