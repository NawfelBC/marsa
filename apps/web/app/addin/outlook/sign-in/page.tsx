import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Script from 'next/script';
import { redirect } from 'next/navigation';
import { issueAddinToken } from '@/lib/addin-auth';
import { SendToken } from './send-token';

export const metadata: Metadata = { title: 'Signing in to Marsa' };
export const dynamic = 'force-dynamic';

/**
 * The Office sign-in dialog's last page (D24): a signed-in user's session becomes a 15-minute token,
 * handed to the task pane with Office.context.ui.messageParent. Signed-out visitors sign in first.
 */
export default async function AddinSignIn() {
  const token = await issueAddinToken();
  if (!token) redirect('/login?addin=1');
  return (
    <>
      <Script
        src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"
        strategy="afterInteractive"
        nonce={(await headers()).get('x-nonce') ?? undefined}
      />
      <SendToken token={token} />
    </>
  );
}
