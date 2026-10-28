import localFont from 'next/font/local';

// Self-hosted variable fonts (B5, redesign v2): work offline and render the 550 weight exactly.
export const geist = localFont({
  src: './fonts/geist-wght.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  variable: '--font-sans',
  fallback: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
});

export const geistMono = localFont({
  src: './fonts/geist-mono-wght.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  variable: '--font-mono',
  fallback: ['ui-monospace', 'Menlo', 'monospace'],
});
