import { continueRender, delayRender } from 'remotion';
import manrope500 from '@fontsource/manrope/files/manrope-latin-500-normal.woff2';
import manrope600 from '@fontsource/manrope/files/manrope-latin-600-normal.woff2';
import manrope700 from '@fontsource/manrope/files/manrope-latin-700-normal.woff2';
import manrope800 from '@fontsource/manrope/files/manrope-latin-800-normal.woff2';

// The app's typeface (packages/ui: Manrope), bundled so renders never depend on Google Fonts.
const faces: Array<[string, string]> = [
  ['500', manrope500],
  ['600', manrope600],
  ['700', manrope700],
  ['800', manrope800],
];

let loaded = false;

export function loadFonts() {
  if (loaded || typeof document === 'undefined') return;
  loaded = true;
  const handle = delayRender('Loading Manrope');
  Promise.all(
    faces.map(([weight, url]) => {
      const face = new FontFace('Manrope', `url(${url}) format('woff2')`, { weight });
      document.fonts.add(face);
      return face.load();
    }),
  )
    .then(() => continueRender(handle))
    .catch((err) => {
      console.error(err);
      continueRender(handle);
    });
}
