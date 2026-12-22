import { afterEach, describe, expect, it, vi } from 'vitest';
import { es as esLocale } from 'date-fns/locale';

vi.mock('next-intl/server', () => ({
  getRequestConfig: (callback: unknown) => callback,
}));

import esMessages from '../../messages/es.json';
import enMessages from '../../messages/en.json';
import ptMessages from '../../messages/pt.json';
import koMessages from '../../messages/ko.json';
import { DEFAULT_LOCALE, resolveAppLocale, SUPPORTED_LOCALES } from './config';
import requestConfig from './request';
import { getDateLocale } from './date-locale';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('app locale resolution', () => {
  it('defaults to Spanish when the env value is missing or invalid', () => {
    expect(DEFAULT_LOCALE).toBe('es');
    expect(SUPPORTED_LOCALES).toContain('es');
    for (const value of [undefined, null, '', '   ', 'fr', 'de-DE', 'es-AR']) {
      expect(resolveAppLocale(value)).toBe('es');
    }
  });

  it('respects every explicitly configured supported locale', () => {
    expect(resolveAppLocale('es')).toBe('es');
    expect(resolveAppLocale('en')).toBe('en');
    expect(resolveAppLocale('pt')).toBe('pt');
    expect(resolveAppLocale('ko')).toBe('ko');
    expect(resolveAppLocale(' EN ')).toBe('en');
  });

  it('falls back to Spanish date labels for invalid locales', () => {
    expect(getDateLocale('fr')).toBe(esLocale);
    expect(getDateLocale('es')).toBe(esLocale);
  });
});

describe('next-intl request config', () => {
  type Config = {
    locale: string;
    messages: Record<string, unknown>;
  };
  const loadConfig = () =>
    (requestConfig as unknown as () => Promise<Config>)();

  it('uses Spanish when NEXT_PUBLIC_APP_LOCALE is unset, blank or invalid', async () => {
    for (const value of ['', '   ', 'fr', 'unknown']) {
      vi.stubEnv('NEXT_PUBLIC_APP_LOCALE', value);
      const cfg = await loadConfig();
      expect(cfg.locale).toBe('es');
      expect(cfg.messages).toEqual(esMessages);
    }
  });

  it('keeps explicit supported language preferences working', async () => {
    const cases = [
      ['es', esMessages],
      ['en', enMessages],
      ['pt', ptMessages],
      ['ko', koMessages],
    ] as const;
    for (const [value, messages] of cases) {
      vi.stubEnv('NEXT_PUBLIC_APP_LOCALE', value);
      const cfg = await loadConfig();
      expect(cfg.locale).toBe(value);
      expect(cfg.messages).toEqual(messages);
    }
  });
});

describe('format locale fallback', () => {
  it('uses Spanish formatting when the env value is unset', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_LOCALE', '');
    vi.resetModules();
    const mod = await import('@/lib/i18n/format-locale');
    expect(mod.APP_FORMAT_LOCALE).toBe('es');
  });

  it('keeps an explicit supported formatting locale', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_LOCALE', 'en');
    vi.resetModules();
    const mod = await import('@/lib/i18n/format-locale');
    expect(mod.APP_FORMAT_LOCALE).toBe('en-US');
  });
});
