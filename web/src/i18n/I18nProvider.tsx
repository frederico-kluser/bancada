import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  I18nContext,
  readStoredLanguage,
  resolveLocale,
  storeLanguage,
  translate,
  translatePlural,
  type I18nValue,
  type LanguagePreference,
} from './core';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<LanguagePreference>(() => readStoredLanguage() ?? 'auto');
  const locale = resolveLocale(preference, typeof navigator === 'undefined' ? [] : navigator.languages);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setPreference = useCallback((next: LanguagePreference) => {
    storeLanguage(next);
    setPreferenceState(next);
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      locale,
      preference,
      setPreference,
      t: (key, vars) => translate(locale, key, vars),
      tp: (key, count, vars) => translatePlural(locale, key, count, vars),
    }),
    [locale, preference, setPreference],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
