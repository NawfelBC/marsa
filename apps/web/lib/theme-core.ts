import { THEME_COLOR, THEME_COOKIE, THEMES, type Theme } from '@marsa/core/enums';

// One light/dark preference for the whole product (design/IMPLEMENTATION.md §6). The cookie carries it so
// the root layout can render <html data-theme> on the server: the page never flashes the other theme.

export { THEME_COLOR, THEME_COOKIE };
/** A year: the preference outlives sessions; the profile copy brings it to a new device at sign-in. */
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Every page opens dark until the person chooses, the landing included. */
export const DEFAULT_THEME: Theme = 'dark';

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** The stored choice when there is one, otherwise the default. */
export function themeFor(stored: string | undefined): Theme {
  return isTheme(stored) ? stored : DEFAULT_THEME;
}

/**
 * The marketing site's own host is static files (scripts/export-site.ts): one HTML for everyone, in the
 * default theme. This runs in <head> before the first paint and applies a saved choice, as the server
 * would have. Its hash is in that site's CSP, so it must stay a fixed string.
 */
export function savedThemeScript(): string {
  const colors = JSON.stringify(THEME_COLOR);
  return `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=(light|dark)(?:;|$)/);if(!m)return;var t=m[1],r=document.documentElement;r.dataset.theme=t;r.style.colorScheme=t;var bar=function(){document.querySelectorAll('meta[name="theme-color"]').forEach(function(e){e.setAttribute('content',${colors}[t])})};bar();document.addEventListener('DOMContentLoaded',bar)}catch(e){}})();`;
}
