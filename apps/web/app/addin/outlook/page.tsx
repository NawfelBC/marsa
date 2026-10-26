import type { Metadata } from 'next';
import Script from 'next/script';
import { Pane } from './pane';

export const metadata: Metadata = { title: 'Marsa for Outlook' };

/** The Outlook task pane (02 §2.15): loaded by the add-in manifest inside Outlook, about 380 px wide. */
export default function OutlookPanePage() {
  return (
    <>
      <Script src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js" strategy="afterInteractive" />
      <Pane />
    </>
  );
}
