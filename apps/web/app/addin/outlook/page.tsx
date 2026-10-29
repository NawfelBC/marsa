import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Script from 'next/script';
import { requestTheme } from '@/lib/theme';
import { Pane } from './pane';

export const metadata: Metadata = { title: 'Marsa for Outlook' };

/** The Outlook task pane (02 §2.15): loaded by the add-in manifest inside Outlook, about 380 px wide. */
export default async function OutlookPanePage() {
  return (
    <>
      <Script
        src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"
        strategy="afterInteractive"
        nonce={(await headers()).get('x-nonce') ?? undefined}
      />
      <Pane theme={await requestTheme()} />
    </>
  );
}
