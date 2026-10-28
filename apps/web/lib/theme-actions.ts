'use server';

import { asSystem, authRepo } from '@marsa/db';
import { tracedAction } from './request-context';
import { db } from './server';
import { getSignedInUser } from './session';
import { isTheme } from './theme-core';

/**
 * Copies a light/dark switch to the signed-in account's profile (design/IMPLEMENTATION.md §6), so a new
 * device picks it up at sign-in. The toggle has already changed the page and set the cookie in the
 * browser; setting the cookie here would make Next.js refresh the route for nothing. An operator viewing as
 * a user saves to their own account.
 */
export const saveThemeAction = tracedAction(async (theme: unknown): Promise<void> => {
  if (!isTheme(theme)) return;
  const user = await getSignedInUser();
  if (user) await authRepo.setTheme(asSystem(db()), user.id, theme);
});
