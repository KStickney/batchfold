/* i18n. One place for locales, paths and translation lookup.
   English lives at the root. Other locales get a prefix when they are added. */

export const SITE = {
  name: 'Batchfold',
  url: 'https://batchfold.northpointdev.workers.dev',
  tagline: 'Whole folders, converted.',
  email: 'hello@batchfold.com',
} as const;

export const DEFAULT_LOCALE = 'en';
export const LOCALES = ['en', 'de', 'es', 'pt-br', 'ja'] as const;
export type Locale = (typeof LOCALES)[number];

/* Locales that have real pages today. Add one here when its content is ready.
   Nothing else in the code has to change. */
export const LIVE_LOCALES: Locale[] = ['en'];

/* Translation files. Only English ships in phase 1. */
const dictionaries = import.meta.glob<{ default: Record<string, unknown> }>(
  '../i18n/ui/*.json',
  { eager: true },
);

type Dict = Record<string, unknown>;

function flatten(input: Dict, prefix = '', out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(input)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') {
      flatten(value as Dict, path, out);
    } else {
      out[path] = String(value);
    }
  }
  return out;
}

const loaded: Partial<Record<Locale, Record<string, string>>> = {};

function dictionaryFor(locale: Locale): Record<string, string> {
  if (loaded[locale]) return loaded[locale]!;
  const entry = Object.entries(dictionaries).find(([path]) =>
    path.endsWith(`/${locale}.json`),
  );
  const flat = entry ? flatten(entry[1].default) : {};
  loaded[locale] = flat;
  return flat;
}

/* t('home.title') in the active locale, with English as the fallback. */
export function useTranslations(locale: Locale = DEFAULT_LOCALE) {
  const primary = dictionaryFor(locale);
  const fallback = dictionaryFor(DEFAULT_LOCALE);

  return function t(key: string): string {
    const value = primary[key] ?? fallback[key];
    if (value === undefined) {
      if (import.meta.env.DEV) console.warn(`[i18n] missing key: ${key}`);
      return key;
    }
    return value;
  };
}

/* Turn an app path into a localised URL path.
   localizePath('/about/', 'de') -> '/de/about/' */
export function localizePath(path: string, locale: Locale = DEFAULT_LOCALE): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (locale === DEFAULT_LOCALE) return clean;
  return clean === '/' ? `/${locale}/` : `/${locale}${clean}`;
}

/* hreflang links for pages that exist. x-default points at English. */
export function alternateLinks(path: string): { hreflang: string; href: string }[] {
  const links: { hreflang: string; href: string }[] = LIVE_LOCALES.map((locale) => ({
    hreflang: locale,
    href: localizePath(path, locale),
  }));
  links.push({ hreflang: 'x-default', href: localizePath(path, DEFAULT_LOCALE) });
  return links;
}
