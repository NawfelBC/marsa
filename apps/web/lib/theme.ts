import 'server-only';
import type { Theme } from '@marsa/core/enums';
import { cookies, headers } from 'next/headers';
import { THEME_COOKIE, themeFor } from './theme-core';

/** This request's theme: the cookie, or the default of the route proxy.ts recorded. */
export async function requestTheme(): Promise<Theme> {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  return themeFor(h.get('x-marsa-path') ?? '/', jar.get(THEME_COOKIE)?.value);
}
