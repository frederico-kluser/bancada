/**
 * Decides when a page heading should take focus: on every client-side
 * navigation to a new path, but not on the first page load (and not again
 * when React StrictMode re-runs effects for the same path).
 */
let lastPath: string | null = null;

export const focusTracker = {
  shouldFocus(pathname: string): boolean {
    if (lastPath === null) {
      lastPath = pathname;
      return false;
    }
    if (lastPath === pathname) return false;
    lastPath = pathname;
    return true;
  },
};
