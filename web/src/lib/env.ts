/** Small browser-environment helpers (mock flag, theme, class names). */

const MOCK_KEY = 'bancada.mock';

function readMockFlag(): boolean {
  if (import.meta.env.VITE_MOCK === '1') return true;
  if (typeof window === 'undefined') return false;
  try {
    const param = new URLSearchParams(window.location.search).get('mock');
    if (param === '1') {
      window.sessionStorage.setItem(MOCK_KEY, '1');
      return true;
    }
    if (param === '0') {
      window.sessionStorage.removeItem(MOCK_KEY);
      return false;
    }
    return window.sessionStorage.getItem(MOCK_KEY) === '1';
  } catch {
    return false;
  }
}

/** True when the in-browser mock API is active (`?mock=1` or `VITE_MOCK=1`). */
export const MOCK = readMockFlag();

export type ThemePreference = 'auto' | 'light' | 'dark';
const THEME_KEY = 'bancada.theme';

export function readTheme(): ThemePreference {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export function applyTheme(theme: ThemePreference): void {
  const root = document.documentElement;
  if (theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  try {
    if (theme === 'auto') window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* storage unavailable: the choice lasts for this session only */
  }
}

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
