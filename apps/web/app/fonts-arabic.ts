import localFont from 'next/font/local';

// IBM Plex Sans Arabic 600, Arabic subset (OFL), for مرسى in the bilingual logo only. Apart from the root
// fonts (fonts.ts) so that only the pages showing that lockup (landing, privacy, terms, /dev/kit) load it.
export const plexArabic = localFont({
  src: './fonts/ibm-plex-sans-arabic-600-arabic.woff2',
  weight: '600',
  style: 'normal',
  display: 'swap',
  variable: '--font-arabic',
  fallback: ['sans-serif'],
});
