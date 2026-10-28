import { THEME_COOKIE, THEMES, type Theme } from '@marsa/core/enums';

// One light/dark preference for the whole product (design/IMPLEMENTATION.md §6). The cookie carries it so
// the root layout can render <html data-theme> on the server: the page never flashes the other theme.

export { THEME_COOKIE };
/** A year: the preference outlives sessions; the profile copy brings it to a new device at sign-in. */
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The marketing pages open light; the app, console, Outlook panel and sign-in open dark. */
const LIGHT_BY_DEFAULT = new Set(['/', '/privacy', '/terms']);

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

export function defaultTheme(path: string): Theme {
  return LIGHT_BY_DEFAULT.has(path) ? 'light' : 'dark';
}

/** The stored choice when there is one, otherwise the route's default. */
export function themeFor(path: string, stored: string | undefined): Theme {
  return isTheme(stored) ? stored : defaultTheme(path);
}

/** The browser's address-bar colour, the theme's --bg. */
export const THEME_COLOR: Record<Theme, string> = { light: '#F6F6F4', dark: '#0F1012' };
