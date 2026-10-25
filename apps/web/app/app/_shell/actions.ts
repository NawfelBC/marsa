'use server';

import { notificationsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { tracedAction } from '@/lib/request-context';
import { clock } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

export const markNotificationsReadAction = tracedAction(async () => {
  const { user, scope } = await requireAppUser();
  await notificationsRepo.markAllNotificationsRead(scope, user.id, clock.now());
  revalidatePath('/app', 'layout');
});
