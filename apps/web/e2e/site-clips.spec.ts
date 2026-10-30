import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// The short clips on the landing page ("Inside Marsa"), recorded from the seeded demo so they never
// drift from the product. Each one drives a real flow with a drawn cursor, captures the screen through
// Chrome's screencast (sharper than Playwright's own video) and encodes a looping MP4 and a poster into
// public/site/, once per theme so the clip matches the page around it. Each run sends real approvals, so
// a theme takes a run of its own (global setup reseeds). Needs a fresh build, ffmpeg and cwebp:
//   SITE_CLIPS=dark pnpm exec playwright test site-clips --project=desktop
//   SITE_CLIPS=light pnpm exec playwright test site-clips --project=desktop

const THEME = process.env.SITE_CLIPS === 'light' ? 'light' : 'dark';
const FRAMES = fileURLToPath(new URL('../test-results/site-clips/', import.meta.url));
const PUBLIC = fileURLToPath(new URL('../public/site/', import.meta.url));

// A visible pointer: Playwright moves the mouse but the browser draws none.
const CURSOR = () => {
  const install = () => {
    const dot = document.createElement('div');
    dot.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l16 9.5-7 1.6-3.6 6.9z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    Object.assign(dot.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      zIndex: '2147483647',
      pointerEvents: 'none',
      transform: 'translate(-100px, -100px)',
      filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.5))',
    });
    const ring = document.createElement('div');
    Object.assign(ring.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '36px',
      height: '36px',
      margin: '-18px 0 0 -18px',
      borderRadius: '50%',
      border: '2px solid #F2753F',
      opacity: '0',
      zIndex: '2147483646',
      pointerEvents: 'none',
    });
    document.documentElement.append(ring, dot);
    let x = -100;
    let y = -100;
    document.addEventListener(
      'mousemove',
      (e) => {
        x = e.clientX;
        y = e.clientY;
        dot.style.transform = `translate(${x - 4}px, ${y - 2}px)`;
      },
      true,
    );
    document.addEventListener(
      'mousedown',
      () => {
        // left/top, not transform: the pulse's `scale` would scale a translate too and fling the ring
        // across the screen.
        ring.style.left = `${x}px`;
        ring.style.top = `${y}px`;
        ring.animate(
          [
            { opacity: 0.9, scale: 0.4 },
            { opacity: 0, scale: 1.3 },
          ],
          { duration: 500, easing: 'ease-out' },
        );
      },
      true,
    );
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
};

interface Recorder {
  stop: () => Promise<Array<{ file: string; at: number }>>;
}

async function record(page: Page, name: string): Promise<Recorder> {
  const dir = `${FRAMES}${name}/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames: Array<{ file: string; at: number }> = [];
  cdp.on('Page.screencastFrame', (frame) => {
    const file = `${dir}${String(frames.length).padStart(5, '0')}.jpg`;
    writeFileSync(file, Buffer.from(frame.data, 'base64'));
    frames.push({ file, at: frame.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  return {
    stop: async () => {
      await cdp.send('Page.stopScreencast');
      return frames;
    },
  };
}

/**
 * Frames arrive only when the screen changes; each lasts until the next one. The poster is taken a second
 * in, once the page has settled (Home's doors are still rising on the first frame).
 */
function encode(clip: string, frames: Array<{ file: string; at: number }>, width: number, hold = 1.5) {
  expect(frames.length).toBeGreaterThan(10);
  const name = `${clip}-${THEME}`;
  const list = frames
    .map((f, i) => {
      const next = frames[i + 1];
      const duration = next ? Math.max(next.at - f.at, 1 / 60) : hold;
      return `file '${f.file}'\nduration ${duration.toFixed(4)}`;
    })
    .join('\n');
  const listFile = `${FRAMES}${name}.txt`;
  // The concat demuxer ignores the last duration unless the last file is listed again.
  writeFileSync(listFile, `ffconcat version 1.0\n${list}\nfile '${frames.at(-1)!.file}'\n`);
  mkdirSync(PUBLIC, { recursive: true });
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    '-vf',
    `fps=30,scale=${width}:-2:flags=lanczos,format=yuv420p`,
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '24',
    '-profile:v',
    'high',
    '-movflags',
    '+faststart',
    '-an',
    `${PUBLIC}${name}.mp4`,
  ]);
  const settled = frames.find((f) => f.at - frames[0]!.at >= 1) ?? frames.at(-1)!;
  // This ffmpeg has no WebP encoder; cwebp does the poster.
  execFileSync('cwebp', [
    '-quiet',
    '-q',
    '80',
    '-resize',
    String(width),
    '0',
    settled.file,
    '-o',
    `${PUBLIC}${name}.webp`,
  ]);
}

const pause = (page: Page, ms: number) => page.waitForTimeout(ms);

async function glide(page: Page, target: Locator, steps = 28) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('target has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}

async function press(page: Page, target: Locator) {
  await glide(page, target);
  await pause(page, 250);
  await page.mouse.down();
  await page.mouse.up();
}

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }, info) => {
  test.skip(!process.env.SITE_CLIPS, 'set SITE_CLIPS=dark or SITE_CLIPS=light');
  test.skip(info.project.name !== 'desktop', 'desktop only');
  test.setTimeout(120_000);
  await page.addInitScript(CURSOR);
  await page.context().addCookies([{ name: 'marsa-theme', value: THEME, url: info.project.use.baseURL! }]);
});

async function signInAt(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await signedIn(page, DEMO.faisal, '/app');
}

async function open(page: Page, width: number, height: number, path: string) {
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  await page.mouse.move(width * 0.62, height * 0.55);
}

test('clip: a quote from Home to sent', async ({ page }) => {
  await signInAt(page, 1440, 810);
  await open(page, 1440, 810, '/app');
  const main = page.locator('main:visible');
  const rec = await record(page, 'clip-quote');
  await pause(page, 1200);
  // The Decide door opens the queue on its first decision, the Air DXB → FRA quote.
  const decide = main.getByRole('link', { name: /^Decide/ }).first();
  // Rest on the door first so the click reads as a choice, not a cut.
  await glide(page, decide);
  await pause(page, 800);
  await press(page, decide);
  await page.waitForURL(/\/app\/approvals/);
  await expect(main.getByRole('heading', { name: 'Air freight, Dubai → Frankfurt' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await pause(page, 900);
  await glide(page, main.locator('.ev-mark').first());
  await pause(page, 900);
  await glide(page, main.getByRole('region', { name: 'Price breakdown' }).first());
  await pause(page, 1100);
  await press(page, main.getByRole('button', { name: 'Approve & send' }).first());
  const dialog = page.getByRole('dialog', { name: 'Approve & send?' });
  await expect(dialog).toBeVisible();
  await pause(page, 900);
  await press(page, dialog.getByRole('button', { name: 'Approve & send' }));
  await expect(dialog).toBeHidden();
  await pause(page, 1800);
  encode('clip-quote', await rec.stop(), 1920);
});

test('clip: a B/L mismatch to a correction request', async ({ page }) => {
  // 1440 wide: at 1120 the check's table scrolls and its Result column is cut off.
  await signInAt(page, 1440, 810);
  await page.goto('/app/shipments/KCS-10342');
  const href = await page.locator('main:visible a[href^="/app/checks/"]').first().getAttribute('href');
  await open(page, 1440, 810, href ?? '/app/shipments/KCS-10342');
  const main = page.locator('main:visible');
  const rec = await record(page, 'clip-check');
  await pause(page, 1000);
  await glide(page, main.getByText('Digits swapped on B/L').first());
  await pause(page, 1200);
  const send = main.getByRole('button', { name: 'Send correction request' });
  await send.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await pause(page, 900);
  await press(page, send);
  const dialog = page.getByRole('dialog', { name: 'Send the correction request?' });
  await expect(dialog).toBeVisible();
  await pause(page, 1100);
  await press(page, dialog.getByRole('button', { name: 'Send' }));
  await expect(dialog).toBeHidden();
  await pause(page, 700);
  // End on the outcome at the top of the check, not on the button.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await pause(page, 1300);
  encode('clip-check', await rec.stop(), 1344);
});

test('clip: an invoice that overcharges to a correction email', async ({ page }) => {
  await signInAt(page, 1120, 630);
  await open(page, 1120, 630, '/app/invoices');
  const main = page.locator('main:visible');
  const rec = await record(page, 'clip-invoice');
  await pause(page, 1000);
  await press(page, main.getByText('INV-20931').first());
  const detail = main;
  await expect(
    detail.getByRole('heading', { level: 1, name: 'Total is AED 2,150 above its lines' }),
  ).toBeVisible();
  await pause(page, 900);
  await glide(page, detail.getByText(/2,150/).first());
  await pause(page, 1300);
  await press(page, detail.getByRole('button', { name: 'Ask supplier to correct' }));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await pause(page, 1100);
  await press(page, dialog.getByRole('button', { name: 'Draft the email' }));
  await pause(page, 1800);
  encode('clip-invoice', await rec.stop(), 1344);
});
