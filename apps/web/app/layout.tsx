import '@marsa/ui/styles/marsa.css';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { containerAppHosts, hostKind } from '@/lib/host-routing';
import { env } from '@/lib/server';
import { requestTheme } from '@/lib/theme';
import { savedThemeScript, THEME_COLOR } from '@/lib/theme-core';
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
  const request = await headers();
  // Only the marketing host: its static copy (scripts/export-site.ts) cannot read the cookie on a server.
  // The Outlook pane, on the app host, keeps its own choice and must not be overridden.
  const marketing =
    hostKind({
      host: request.get('host'),
      appUrl: env().APP_URL,
      marketingUrl: env().MARKETING_URL,
      extraAppHosts: containerAppHosts(process.env),
    }) === 'marketing';
  return (
    // The Outlook pane may switch data-theme before hydration (its saved flag): not a mismatch to report.
    <html
      lang="en"
      data-theme={theme}
      className={`${geist.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {marketing ? (
          <script
            nonce={request.get('x-nonce') ?? undefined}
            dangerouslySetInnerHTML={{ __html: savedThemeScript() }}
          />
        ) : null}
      </head>
      <body>
        <Providers>{children}</Providers>
        <ServiceWorker />
      </body>
    </html>
  );
}
