import localFont from 'next/font/local';

// Self-hosted variable fonts (B5): work offline and render the kit's 650/750 weights exactly.
export const manrope = localFont({
  src: './fonts/manrope-latin-wght.woff2',
  weight: '200 800',
  style: 'normal',
  display: 'swap',
  variable: '--font-manrope',
  fallback: ['system-ui', 'sans-serif'],
});

export const jetbrainsMono = localFont({
  src: './fonts/jetbrains-mono-latin-wght.woff2',
  weight: '100 800',
  style: 'normal',
  display: 'swap',
  variable: '--font-mono',
  fallback: ['ui-monospace', 'monospace'],
});
