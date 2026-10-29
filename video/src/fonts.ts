import { continueRender, delayRender } from 'remotion';
import geist from '../../apps/web/app/fonts/geist-wght.woff2';

// The app's typeface (Geist, the variable file apps/web self-hosts), bundled so renders never depend on a
// font service. The kit's tokens sit under :root[data-theme], and the screens were captured in dark.
let loaded = false;

export function loadFonts() {
  if (loaded || typeof document === 'undefined') return;
  loaded = true;
  document.documentElement.dataset.theme = 'dark';
  document.documentElement.style.setProperty('--font-sans', 'Geist');
  const handle = delayRender('Loading Geist');
  const face = new FontFace('Geist', `url(${geist}) format('woff2')`, { weight: '100 900' });
  document.fonts.add(face);
  face
    .load()
    .then(() => continueRender(handle))
    .catch((err) => {
      console.error(err);
      continueRender(handle);
    });
}
