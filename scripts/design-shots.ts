// Screenshots a real route at 1440 and 390 in both themes and compares each with its reference in
// design/reference (design/IMPLEMENTATION.md §9). Prints the share of differing pixels over the area both
// images cover, the height difference, and writes the screenshot and a diff image to design/shots/.
//
// Needs the app running on the seeded test database: `pnpm design:serve [--seed]`.
//
// Usage: pnpm design:shots --route /app --desktop Main --phone PhoneHome [--user faisal|operator|none]
//        [--theme light|dark] [--base http://localhost:3200] [--name home] [--viewport (first screen only)]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium, type Browser, type BrowserContextOptions } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { E2E_PASSWORD } from '../apps/web/e2e/env';

function repoRoot(): string {
  let dir = process.cwd();
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const up = dirname(dir);
    if (up === dir) throw new Error('run inside the repo');
    dir = up;
  }
  return dir;
}

const ROOT = repoRoot();
const REFERENCE = join(ROOT, 'design/reference');
const OUT = join(ROOT, 'design/shots');
const USERS: Record<string, string> = {
  faisal: 'faisal@kanzaracargo.ae',
  khalid: 'khalid@kanzaracargo.ae',
  operator: 'nawfel@marsa.local',
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

type Theme = 'light' | 'dark';

interface Shot {
  width: 'desktop' | 'phone';
  reference: string;
  context: BrowserContextOptions;
}

/** Share of differing pixels over the overlap, and the height gap (in CSS pixels). */
function compare(actualPath: string, referencePath: string, diffPath: string, scale: number) {
  const a = PNG.sync.read(readFileSync(actualPath));
  const b = PNG.sync.read(readFileSync(referencePath));
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const crop = (img: PNG) => {
    const out = new PNG({ width, height });
    PNG.bitblt(img, out, 0, 0, width, height, 0, 0);
    return out;
  };
  const diff = new PNG({ width, height });
  const differing = pixelmatch(crop(a).data, crop(b).data, diff.data, width, height, { threshold: 0.1 });
  writeFileSync(diffPath, PNG.sync.write(diff));
  return {
    percent: (100 * differing) / (width * height),
    heightGap: Math.round((a.height - b.height) / scale),
  };
}

async function signIn(browser: Browser, base: string, user: string, options: BrowserContextOptions) {
  const context = await browser.newContext({ ...options, baseURL: base });
  if (user === 'none') return context;
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(USERS[user] ?? user);
  await page.getByLabel('Password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  await page.close();
  return context;
}

async function main(): Promise<void> {
  const base = arg('base') ?? 'http://localhost:3200';
  const route = arg('route');
  if (!route) throw new Error('--route is required');
  const user = arg('user') ?? 'faisal';
  const name = arg('name') ?? (route.replace(/^\/+/, '').replace(/[/[\]]+/g, '-') || 'root');
  const themes: Theme[] = arg('theme') ? [arg('theme') as Theme] : ['light', 'dark'];
  const shots: Shot[] = [];
  const desktop = arg('desktop');
  const phone = arg('phone');
  if (desktop)
    shots.push({ width: 'desktop', reference: desktop, context: { viewport: { width: 1440, height: 900 } } });
  if (phone)
    shots.push({
      width: 'phone',
      reference: phone,
      context: {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    });
  if (shots.length === 0) throw new Error('give --desktop and/or --phone reference names');
  mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch();
  try {
    for (const shot of shots) {
      const context = await signIn(browser, base, user, shot.context);
      for (const theme of themes) {
        await context.addCookies([{ name: 'marsa-theme', value: theme, url: base }]);
        const page = await context.newPage();
        await page.goto(route, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        // An error page would compare as "a few % different" and hide the failure: stop instead.
        const broken = await page.getByText('Something went wrong').count();
        if (broken > 0 || (user !== 'none' && page.url().includes('/login')))
          throw new Error(
            `${route} did not render (${broken > 0 ? 'error page' : 'signed out'}) at ${shot.width} ${theme}`,
          );
        const file = join(OUT, `${name}.${shot.width}.${theme}.png`);
        await page.screenshot({
          path: file,
          fullPage: !process.argv.includes('--viewport'),
          animations: 'disabled',
          caret: 'hide',
        });
        await page.close();
        const reference = join(REFERENCE, `${shot.reference}.${theme}.png`);
        const scale = shot.width === 'phone' ? 2 : 1;
        const result = compare(file, reference, file.replace(/\.png$/, '.diff.png'), scale);
        process.stdout.write(
          `${name} ${shot.width} ${theme}: ${result.percent.toFixed(2)}% differ, height ${result.heightGap >= 0 ? '+' : ''}${result.heightGap}px vs ${shot.reference}\n`,
        );
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
