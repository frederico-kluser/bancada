import { createContext, useContext } from 'react';

import type { Locale } from '../lib/format';
import { en, type MessageKey, type Messages } from './en';
import { ptBR } from './pt-BR';

export type { Locale, MessageKey };
export type LanguagePreference = 'auto' | Locale;
export type Vars = Record<string, string | number>;

export const dictionaries: Record<Locale, Messages> = { en, 'pt-BR': ptBR };

/** Keys that have plural forms, without the `.one` / `.other` suffix. */
export type PluralKey = MessageKey extends infer K
  ? K extends `${infer Base}.other`
    ? Base
    : never
  : never;

/** Picks the first supported language from the browser's preference list. */
export function detectLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const tag = language.toLowerCase();
    if (tag.startsWith('pt')) return 'pt-BR';
    if (tag.startsWith('en')) return 'en';
  }
  return 'en';
}

export function resolveLocale(preference: LanguagePreference, languages: readonly string[]): Locale {
  return preference === 'auto' ? detectLocale(languages) : preference;
}

/** Replaces `{name}` placeholders; unknown placeholders are left untouched. */
export function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

export function translate(locale: Locale, key: MessageKey, vars?: Vars): string {
  const template = dictionaries[locale][key] ?? en[key] ?? key;
  return interpolate(template, vars);
}

const pluralRules = new Map<Locale, Intl.PluralRules>();

export function translatePlural(locale: Locale, key: PluralKey, count: number, vars?: Vars): string {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  const form = rules.select(count) === 'one' ? 'one' : 'other';
  const fullKey = `${key}.${form}` as MessageKey;
  return translate(locale, fullKey, { count, ...vars });
}

export interface I18nValue {
  locale: Locale;
  preference: LanguagePreference;
  setPreference: (preference: LanguagePreference) => void;
  t: (key: MessageKey, vars?: Vars) => string;
  tp: (key: PluralKey, count: number, vars?: Vars) => string;
}

const fallback: I18nValue = {
  locale: 'en',
  preference: 'auto',
  setPreference: () => undefined,
  t: (key, vars) => translate('en', key, vars),
  tp: (key, count, vars) => translatePlural('en', key, count, vars),
};

export const I18nContext = createContext<I18nValue>(fallback);

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

export const LANGUAGE_STORAGE_KEY = 'bancada.language';

export function readStoredLanguage(): LanguagePreference | null {
  try {
    const value = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return value === 'auto' || value === 'en' || value === 'pt-BR' ? value : null;
  } catch {
    return null;
  }
}

export function storeLanguage(preference: LanguagePreference): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, preference);
  } catch {
    /* ignore: private mode */
  }
}
