// TEMPORARY: the old kit stays loaded under the new one until the last screen has moved.
import '@marsa/ui/styles/legacy/harbour.css';
import '@marsa/ui/styles/legacy/harbour-mobile.css';
import '@marsa/ui/styles/legacy/harbour-app.css';
import '@marsa/ui/styles/marsa.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { requestTheme } from '@/lib/theme';
import { THEME_COLOR } from '@/lib/theme-core';
import { geist, geistMono } from './fonts';
import { ServiceWorker } from './_components/service-worker';
import { Providers } from './providers';

// Every page is rendered per request: the content security policy's nonce (proxy.ts) changes each time,
// and a prerendered page could not carry it.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: 'Marsa', template: '%s · Marsa' },
  description:
    'An AI crew for Gulf freight forwarders. Your team approves everything that leaves the building.',
  applicationName: 'Marsa',
  // The app is never indexed; the marketing pages opt back in (B94).
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Marsa', statusBarStyle: 'black-translucent' },
  // Icons come from the file conventions: app/icon.svg, app/favicon.ico, app/apple-icon.png (pnpm brand:icons).
};

export async function generateViewport(): Promise<Viewport> {
  const theme = await requestTheme();
  return {
    themeColor: THEME_COLOR[theme],
    colorScheme: theme,
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
  };
}

// The theme is decided on the server (cookie, else the route's default), so the first paint is already right.
export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = await requestTheme();
  return (
    // The Outlook pane may switch data-theme before hydration (its saved flag): not a mismatch to report.
    <html
      lang="en"
      data-theme={theme}
      className={`${geist.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <body>
        <Providers>{children}</Providers>
        <ServiceWorker />
      </body>
    </html>
  );
}
