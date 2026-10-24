import '@marsa/ui/styles/marsa.css';
import '@marsa/ui/styles/marsa-mobile.css';
import '@marsa/ui/styles/marsa-app.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { jetbrainsMono, manrope } from './fonts';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: { default: 'Marsa', template: '%s · Marsa' },
  description:
    'An AI crew for Gulf freight forwarders. Your team approves everything that leaves the building.',
};

export const viewport: Viewport = {
  themeColor: '#16171A',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${manrope.variable} ${jetbrainsMono.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
