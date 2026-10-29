import 'server-only';
import type { Theme } from '@marsa/core/enums';
import { cookies } from 'next/headers';
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, themeFor } from './theme-core';

/** This request's theme: the cookie, or the default. */
export async function requestTheme(): Promise<Theme> {
  return themeFor((await cookies()).get(THEME_COOKIE)?.value);
}

/**
 * At sign-in, the person's saved light/dark choice follows them to this device (design/IMPLEMENTATION.md
 * §6). Every sign-in path calls this: password, the private demo link and Microsoft 365.
 */
export async function rememberThemeAtSignIn(saved: Theme | null | undefined): Promise<void> {
  if (!saved) return;
  (await cookies()).set(THEME_COOKIE, saved, { path: '/', maxAge: THEME_COOKIE_MAX_AGE, sameSite: 'lax' });
}
