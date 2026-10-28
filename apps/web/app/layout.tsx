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
  icons: {
    icon: [
      { url: '/icons/icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/icon-180.png', sizes: '180x180' }],
  },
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
    <html lang="en" data-theme={theme} className={`${geist.variable} ${geistMono.variable}`}>
      <body>
        <Providers>{children}</Providers>
        <ServiceWorker />
      </body>
    </html>
  );
}
