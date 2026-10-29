import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Script from 'next/script';
import { requestTheme } from '@/lib/theme';
import { Pane } from './pane';
import { applySavedTheme } from './theme-flag';

export const metadata: Metadata = { title: 'Marsa for Outlook' };

/** The Outlook task pane (02 §2.15): loaded by the add-in manifest inside Outlook, about 380 px wide. */
export default async function OutlookPanePage() {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <>
      {/* Before the pane paints: the theme the person chose in this pane last time. */}
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: applySavedTheme }} />
      <Script
        src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"
        strategy="afterInteractive"
        nonce={nonce}
      />
      <Pane theme={await requestTheme()} />
    </>
  );
}
