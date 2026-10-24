import { notFound } from 'next/navigation';
import { devToolsEnabled } from '@/lib/dev-tools';
import { env } from '@/lib/env';

// Development/test only: throws during render so the error boundary and server error logging can be
// verified end to end.
export const dynamic = 'force-dynamic';

export default function BoomPage() {
  if (!devToolsEnabled(env().APP_ENV)) notFound();
  throw new Error('Deliberate test error from /dev/boom');
}
