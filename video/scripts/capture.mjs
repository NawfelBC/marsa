// Captures every screen the video uses from the real app, on the seeded demo tenant, and records the
// boxes the scenes zoom to. Usage (from video/): node scripts/capture.mjs [--skip-build] [--keep-server]
// [--launch-only] (only the launch video's shots, merged into the existing manifest) [--advisory-only] (only
// scene 13's advisory, merged the same way).
//
// 1. Builds the committed app (HEAD) in its own git worktree, so a half-edited working tree or another
//    build running in apps/web cannot leak into the screenshots.
// 2. Resets a dedicated database (marsa_video) and seeds the canonical demo (27 Oct 2026, 09:46 Dubai).
// 3. Serves the build with the clock pinned to the anchor and AI answered from recordings only.
// 4. Walks the screens at 1440×810 (DPR 2) and 390×844 (DPR 3), writes PNGs and public/screens/manifest.json.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const VIDEO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(VIDEO, '..');
const OUT = join(VIDEO, 'public/screens');
const args = new Set(process.argv.slice(2));

const APP_DIR = process.env.VIDEO_APP_DIR ?? join(tmpdir(), 'marsa-video-app');
const PG = process.env.VIDEO_PG_URL ?? 'postgres://marsa:marsa@localhost:5433';
const DB_NAME = 'marsa_video';
const DATABASE_URL = `${PG}/${DB_NAME}`;
const PORT = Number(process.env.VIDEO_PORT ?? 3300);
const BASE = `http://localhost:${PORT}`;
// Local-only values for a throwaway database; never used anywhere real.
const PASSWORD = 'video-demo-password-2026';
const ANCHOR = '2026-10-27';
const APP_NOW = '2026-10-27T05:46:00.000Z'; // 09:46 Asia/Dubai, the canonical anchor (09 §1.3)

const USERS = {
  faisal: 'faisal@kanzaracargo.ae',
  sara: 'sara@kanzaracargo.ae',
  operator: 'nawfel@marsa.local',
};

// VIDEO_APP_NOW='' leaves the clock unpinned, as demo:check runs it: the demo clock then ticks on from the
// reset, and scenario 11's recorded AI answers (made a minute or two after it) match.
const appNow = process.env.VIDEO_APP_NOW ?? APP_NOW;
const appEnv = {
  ...process.env,
  APP_ENV: 'test',
  DATABASE_URL,
  AUTH_SECRET: 'video-capture-local-secret-000000000000000',
  APP_URL: BASE,
  DEMO_PASSWORD: PASSWORD,
  ...(appNow ? { APP_NOW: appNow } : {}),
  AI_PROVIDER: 'fake',
  AI_FAKE_MODE: 'replay',
  AI_OFFLINE_MODE: 'true',
  // A call with no recording leaves its input here, to compare with the recordings.
  AI_FIXTURE_MISS_DIR: join(VIDEO, '.capture/fixture-misses'),
  GEMINI_API_KEY: '',
  MAILER_DRIVER: 'smtp',
  // Any Mailpit: nothing reaches a real inbox. 127.0.0.1, not localhost (slow localhost lookups here).
  SMTP_HOST: process.env.VIDEO_SMTP_HOST ?? '127.0.0.1',
  SMTP_PORT: process.env.VIDEO_SMTP_PORT ?? '1025',
  LOG_LEVEL: 'warn',
};

function run(cmd, argv, opts = {}) {
  const res = spawnSync(cmd, argv, { stdio: 'inherit', ...opts });
  if (res.status !== 0) throw new Error(`${cmd} ${argv.join(' ')} failed (${res.status})`);
}

function prepareApp() {
  const head = spawnSync('git', ['-C', REPO, 'rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
  }).stdout.trim();
  const shot = () =>
    spawnSync('git', ['-C', APP_DIR, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  if (!existsSync(APP_DIR)) {
    run('git', ['-C', REPO, 'worktree', 'add', '--detach', APP_DIR, 'HEAD']);
  } else if (!args.has('--skip-build')) {
    run('git', ['-C', APP_DIR, 'checkout', '--detach', '--force', head]);
  }
  const built = existsSync(join(APP_DIR, 'apps/web/.next/BUILD_ID'));
  if (args.has('--skip-build') && built) return shot();
  run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], { cwd: APP_DIR });
  run('pnpm', ['--filter', '@marsa/web', 'build'], {
    cwd: APP_DIR,
    env: { ...process.env, APP_ENV: 'test' },
  });
  return head;
}

function resetDatabase() {
  const admin = `${PG}/postgres`;
  run('psql', [
    admin,
    '-q',
    '-c',
    `drop database if exists ${DB_NAME} with (force)`,
    '-c',
    `create database ${DB_NAME}`,
  ]);
  run('psql', [DATABASE_URL, '-q', '-c', 'create extension if not exists vector']);
  run('pnpm', ['--filter', '@marsa/db', 'migrate'], { cwd: APP_DIR, env: appEnv });
  run('pnpm', ['--filter', '@marsa/db', 'seed', `--anchor=${ANCHOR}`], { cwd: APP_DIR, env: appEnv });
}

async function startProcess(cwd, argv, health, env = appEnv) {
  const child = spawn('pnpm', argv, { cwd, env, stdio: ['ignore', 'ignore', 'inherit'], detached: true });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(health)).ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${argv.join(' ')} did not start`);
}

const startServer = () =>
  startProcess(
    join(APP_DIR, 'apps/web'),
    ['exec', 'next', 'start', '--port', String(PORT)],
    `${BASE}/api/health`,
  );

// The worker runs queued jobs (the brief, the approval executor). It starts only for the last steps, so
// its scheduled scans cannot change what the earlier screens show.
const WORKER_PORT = PORT + 2;
const startWorker = () =>
  // From source (as `pnpm dev` does): the bundled dist cannot find sharp's native package in a fresh worktree.
  startProcess(
    join(APP_DIR, 'apps/worker'),
    ['exec', 'tsx', 'src/index.ts'],
    `http://localhost:${WORKER_PORT}/health`,
    {
      ...appEnv,
      WORKER_HEALTH_PORT: String(WORKER_PORT),
    },
  );

// ---- Boxes -------------------------------------------------------------------------------------

/**
 * Finds the deepest visible element whose text contains `text` (text split over several nodes is fine),
 * optionally widened to its closest ancestor matching `closest` (none found = no box, so a changed screen
 * fails loudly), and to the width of its closest ancestor matching `span`. Returns page CSS pixels.
 */
async function findBox(page, spec) {
  return page.evaluate(({ text, closest, last, span }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
    };
    const matches = [...document.querySelectorAll('body *')].filter(
      (e) => !['SCRIPT', 'STYLE'].includes(e.tagName) && e.textContent?.includes(text) && visible(e),
    );
    // Deepest = no visible child also matches.
    const deepest = matches.filter((e) => !matches.some((m) => m !== e && e.contains(m)));
    let el = last ? deepest[deepest.length - 1] : deepest[0];
    if (!el) return null;
    if (closest) el = el.closest(closest);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const wide = span ? el.closest(span)?.getBoundingClientRect() : null;
    if (span && !wide) return null;
    const x = wide ? wide.x : r.x;
    const w = wide ? wide.width : r.width;
    return {
      x: x + scrollX,
      y: r.y + scrollY,
      w,
      h: r.height,
      text: el.textContent?.replace(/\s+/g, ' ').trim().slice(0, 240),
    };
  }, spec);
}

// A section with its heading (.sec), a bordered panel, a phone group, or any other section of the page.
const card = (text) => ({ text, closest: '.sec, .panel, .group, section' });
const row = (text) => ({ text, closest: '.row, .item, tr, li' });
const btn = (text) => ({ text, closest: 'button, a' });

// ---- Capture -----------------------------------------------------------------------------------

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 },
  // DPR 3 so the 390 px phone layout is 1170 px wide: sharp at the 1080 px portrait output.
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

const manifest = { desktop: {}, phone: {} };
const MANIFEST = join(OUT, 'manifest.json');

async function signIn(page, email) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

async function settle(page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

/**
 * Shoots the current page in one context; `boxes` maps names to finder specs (a "?" suffix = optional).
 * `scrollTo`: text of an element to scroll into view first (inside a pane that scrolls on its own).
 */
async function shoot(page, kind, name, boxes, { scrollTo, before, wide } = {}) {
  // `wide`: a wider desktop window for a screen whose table overflows at 1440 (still the real app).
  const normal = page.viewportSize();
  if (wide && kind === 'desktop') await page.setViewportSize({ width: wide, height: normal.height });
  await settle(page);
  if (before) await before(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  if (scrollTo) {
    await page.evaluate((text) => {
      const all = [...document.querySelectorAll('main *')].filter(
        (e) => e.textContent?.includes(text) && e.getBoundingClientRect().width > 0,
      );
      const el = all.find((e) => !all.some((m) => m !== e && e.contains(m)));
      el?.scrollIntoView({ block: 'start' });
    }, scrollTo);
    await page.waitForTimeout(300);
  }
  const file = `${name}-${kind}.png`;
  // A viewport as tall as the page (not fullPage): fixed bars then sit at the page's real top and bottom
  // instead of being painted over the middle of the content.
  const viewport = page.viewportSize();
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, tall) });
  await settle(page);
  const size = { w: viewport.width, h: Math.max(viewport.height, tall) };
  await page.screenshot({ path: join(OUT, file), animations: 'disabled', caret: 'hide' });
  const found = {};
  for (const [key, spec] of Object.entries(boxes)) {
    const optional = key.endsWith('?');
    const id = optional ? key.slice(0, -1) : key;
    const b = await findBox(page, spec);
    // The text lets a scene quote a figure exactly as the screen shows it (launch video).
    if (b)
      found[id] = {
        x: Math.round(b.x),
        y: Math.round(b.y),
        w: Math.round(b.w),
        h: Math.round(b.h),
        ...(name.startsWith('launch-') ? { text: b.text } : {}),
      };
    else if (!optional && !args.has('--lenient'))
      throw new Error(`${file}: no element for box "${id}" (${JSON.stringify(spec)})`);
    else console.warn(`  ${file}: optional box "${id}" not found`);
  }
  await page.setViewportSize(normal);
  manifest[kind][name] = {
    file,
    width: size.w,
    height: size.h,
    dpr: VIEWPORTS[kind].deviceScaleFactor,
    boxes: found,
  };
  console.log(`  ${file} ${size.w}×${size.h} · ${Object.keys(found).length} boxes`);
}

/** The href of the first visible link in `main` whose text contains `text`, on page `from`. */
async function linkFrom(page, from, text) {
  await page.goto(`${BASE}${from}`);
  await settle(page);
  const href = await page.evaluate((t) => {
    const a = [...document.querySelectorAll('a[href]')].find(
      (l) => l.textContent?.includes(t) && l.getBoundingClientRect().width > 0,
    );
    return a?.getAttribute('href') ?? null;
  }, text);
  if (!href) throw new Error(`No link "${text}" on ${from}`);
  return href;
}

/** The same screen in both widths. `path` may be a function of the page (to follow a link). */
async function both(pages, name, path, boxes, opts) {
  // Links are followed on the desktop layout (some phone rows are buttons); the URL is the same.
  const target = typeof path === 'function' ? await path(pages.desktop) : path;
  for (const [kind, page] of Object.entries(pages)) {
    await page.goto(`${BASE}${target}`);
    await shoot(page, kind, name, typeof boxes === 'function' ? boxes(kind) : boxes, opts);
  }
}

// ---- Launch video ------------------------------------------------------------------------------

/**
 * The launch video's job (README › Launch video): demo scenario 11, the DG sea export to Rotterdam, run
 * from /ops/demo as the presenter would. The worker runs the crew; supplier replies are set to Fast.
 * Runs last: it needs the worker, and "+2 days" (Dhow Point's follow-up) moves the demo clock.
 */
async function captureLaunch(app, ops) {
  console.log('Launch: seeded screens');
  const op = ops.desktop;
  const desk = app.desktop;
  // The screens the demo video also uses, captured again from the latest app (the demo keeps its own,
  // matched to its boxes).
  await both(
    app,
    'launch-check',
    (page) => linkFrom(page, '/app/shipments/KCS-10342', 'Document cross-check'),
    {
      'title?': { text: '1 mismatch before the B/L is final' },
      'weight?': row('Gross weight'),
      'flag?': { text: 'Digits swapped' },
    },
  );
  await both(app, 'launch-invoice', (page) => linkFrom(page, '/app/invoices', 'INV-20931'), {
    'gap?': { text: 'Total is AED 2,150 above' },
    'waiting?': row('Waiting time'),
  });
  await both(ops, 'launch-brief', '/ops/demo/whatsapp', {
    'phone?': { text: 'Business account · Chief of Staff', closest: '.wa-phone' },
    'brief?': { text: 'Good morning', closest: '.wa-brief', last: true },
  });
  // A drafted quote with its margin, then the same quote once approved and sent (Q-1194, seeded).
  const quoteHref = await linkFrom(desk, '/app/approvals', 'Quote ready: Air DXB');
  await both(app, 'launch-quote', quoteHref, {
    'breakdown?': card('Price breakdown'),
    'total?': row('Price to customer'),
    'approve?': btn('Approve & send'),
    'draftKg?': { text: '420 kg', closest: 'mark, span' },
    'options?': { text: 'Option B, via Doha' },
  });
  await both(
    app,
    'launch-margin',
    quoteHref,
    { 'breakdown?': card('Price breakdown'), 'total?': row('Price to customer'), 'margin?': row('Margin') },
    { scrollTo: 'Price breakdown' },
  );
  await desk.goto(`${BASE}${quoteHref}`);
  await settle(desk);
  await desk.locator('main:visible').getByRole('button', { name: 'Approve & send' }).first().click();
  await desk
    .getByRole('dialog', { name: 'Approve & send?' })
    .getByRole('button', { name: 'Approve & send' })
    .click();
  await desk.waitForURL((u) => !u.pathname.endsWith(quoteHref.split('/').pop() ?? ''), { timeout: 15_000 });
  await desk.goto(`${BASE}${quoteHref}`);
  await desk
    .locator('main:visible')
    .getByText(/^Sent \d\d:\d\d$/)
    .first()
    .waitFor({ timeout: 60_000 });
  await both(app, 'launch-sent', quoteHref, { 'sent?': { text: 'Sent ' } });

  await op.goto(`${BASE}/ops/demo`);
  await settle(op);
  const full = op.getByRole('button', { name: 'Full', exact: true });
  if ((await full.getAttribute('aria-pressed')) !== 'true') {
    await full.click();
    await op.getByRole('button', { name: 'Full', exact: true, pressed: true }).waitFor({ timeout: 180_000 });
  }
  await both(app, 'launch-cost', (page) => linkFrom(page, '/app/approvals', 'Bill AED 600 of waiting time'), {
    'header?': { text: 'Bill AED 600 of waiting time', closest: 'section', last: true },
    'approve?': btn('Approve & bill'),
  });

  await captureAdvisory(app, ops);
  try {
    await captureProcurement(app, ops);
  } catch (err) {
    // Until scenario 11's AI recordings are committed it cannot run offline: the scenes then show
    // labelled placeholders (README › Launch video).
    console.warn(`  Scenario 11 did not run, its screens are not captured: ${err.message.split('\n')[0]}`);
  }
}

/**
 * Demo scenario 13, Meridian's war risk surcharge advisory (scene 13, Disruption Watch): the Shipment
 * Controller reads it, the card shows what it touches, and the notices and revised quotes are drafted.
 */
async function captureAdvisory(app, ops) {
  console.log('Launch: scenario 13, carrier advisory');
  const op = ops.desktop;
  const desk = app.desktop;
  await op.goto(`${BASE}/ops/demo`);
  await settle(op);
  const scenario = op.locator('tr[data-scenario="carrier_advisory"]');
  await scenario.getByRole('button', { name: /^Run( again)?:/ }).click();
  await scenario.getByText(/^Done/).waitFor({ timeout: 180_000 });
  // The list links each row from its first cell (the date), not from the title.
  await desk.goto(`${BASE}/app/advisories`);
  await settle(desk);
  const href = await desk
    .locator('main:visible')
    .getByRole('row', { name: /War Risk Surcharge/ })
    .getByRole('link')
    .first()
    .getAttribute('href');
  if (!href) throw new Error('No War Risk advisory on /app/advisories');
  // The drafts come a moment after the read: shoot the card once it says so.
  const drafted = Date.now() + 2 * 60_000;
  for (;;) {
    await desk.goto(`${BASE}${href}`);
    await settle(desk);
    if (
      (await desk
        .locator('main:visible')
        .getByText(/were drafted on/)
        .count()) > 0
    )
      break;
    if (Date.now() > drafted) {
      console.warn('  the notices were not drafted in 2 minutes: shooting the card as it is');
      break;
    }
    await desk.waitForTimeout(5_000);
  }
  await both(app, 'launch-advisory', href, {
    'title?': { text: 'War Risk', closest: 'h1, h2' },
    'meta?': { text: 'Email from', closest: 'span, p' },
    'affects?': { text: `Impact (`, closest: 'section' },
    'headline?': { text: 'affected', closest: 'h2, h3' },
    'drafted?': { text: 'were drafted on', closest: 'p' },
    'changes?': { text: 'carrier’s words', closest: 'section' },
    'words?': { text: '“WRS: USD 75', closest: 'td, li, div' },
  });
}

/**
 * Demo scenario 11, the DG sea export to Rotterdam, run from /ops/demo as the presenter would: the worker
 * runs the crew, supplier replies are set to Fast, Maas Cargo's WhatsApp text is pasted. Last, because
 * "+2 days" (Dhow Point's follow-up) moves the demo clock.
 */
async function captureProcurement(app, ops) {
  console.log('Launch: scenario 11, DG sea export');
  const op = ops.desktop;
  const desk = app.desktop;
  await op.goto(`${BASE}/ops/demo`);
  await settle(op);
  const pace = op.getByRole('region', { name: 'Controls' }).getByRole('group', { name: 'Supplier replies' });
  await pace.getByRole('button', { name: 'Fast' }).click();
  const scenario = op.locator('tr[data-scenario="dg_sea_export"]');
  await scenario.getByRole('button', { name: /^Run( again)?:/ }).click();
  await scenario.getByText(/^Done/).waitFor({ timeout: 180_000 });

  // The batch of rate requests waiting for approval, and the quote it belongs to.
  const batchHref = await linkFrom(desk, '/app/approvals', 'Rotterdam');
  await both(app, 'launch-batch', batchHref, {
    'title?': { text: 'Ask 8 suppliers for rates' },
    'approve?': btn('Approve & send'),
    'plan?': card('You need:'),
    'requests?': { text: '8 rate requests' },
    'why?': { text: 'Why: Covers NL', closest: 'li, .item, .row, div' },
  });
  // The batch names its quote (Q-…) without linking it: find it through the quotes search.
  const number = (
    await desk
      .locator('main:visible')
      .getByText(/Q-\d{4} · reply by/)
      .first()
      .textContent()
  )?.match(/Q-\d{4}/)?.[0];
  if (!number) throw new Error('The batch approval does not name its quote');
  const quoteHref = await linkFrom(desk, `/app/quotes?view=all&q=${number}`, number);
  await both(app, 'launch-rfq', quoteHref, {
    'request?': card('Original request'),
    'dg?': { text: 'Class 3' },
    'weight?': { text: '34,800' },
    'route?': { text: 'Rotterdam' },
  });

  console.log('  approving the batch');
  await desk.goto(`${BASE}${batchHref}`);
  await settle(desk);
  await desk.locator('main:visible').getByRole('button', { name: 'Approve & send' }).first().click();
  await desk
    .getByRole('dialog')
    .getByRole('button', { name: /^Approve/ })
    .click();
  await desk.getByRole('dialog').waitFor({ state: 'detached', timeout: 30_000 });
  console.log('  waiting for the supplier replies');

  const rates = desk.locator('main:visible').getByRole('region', { name: 'Supplier rates' });
  const until = async (text, minutes) => {
    const deadline = Date.now() + minutes * 60_000;
    for (;;) {
      await desk.goto(`${BASE}${quoteHref}`);
      await settle(desk);
      if ((await rates.getByText(text).count()) > 0) return;
      if (Date.now() > deadline) throw new Error(`No "${text}" in Supplier rates after ${minutes} minutes`);
      await desk.waitForTimeout(8_000);
    }
  };
  await until('Recommended', 8);
  console.log("  pasting Maas Cargo's WhatsApp reply");
  await op.reload();
  const text = await op.getByRole('region', { name: 'Rate procurement' }).locator('pre').textContent();
  // Recording a reply is for the pricing team (Sara), as in demo:check; Faisal only sees the offers.
  const saraCtx = await desk
    .context()
    .browser()
    .newContext({ ...VIEWPORTS.desktop, reducedMotion: 'reduce', colorScheme: 'dark' });
  const sara = await saraCtx.newPage();
  await signIn(sara, USERS.sara);
  await sara.goto(`${BASE}${quoteHref}`);
  await settle(sara);
  const saraRates = sara.locator('main:visible').getByRole('region', { name: 'Supplier rates' });
  await saraRates.getByText('Add a reply that came by WhatsApp').click();
  await saraRates.getByLabel('Supplier').selectOption({ label: 'Maas Cargo Partners' });
  await saraRates.getByLabel('Their message').fill(text ?? '');
  await saraRates.getByRole('button', { name: 'Add reply' }).click();
  await saraRates.getByText('Added. The Procurement Officer is reading it.').waitFor({ timeout: 60_000 });
  await saraCtx.close();
  // Replies land over a few minutes; Dhow Point never answers. Wait until the count stops moving.
  const inCount = async () => {
    await desk.goto(`${BASE}${quoteHref}`);
    await settle(desk);
    const t = await rates
      .getByText(/\d+ of 8 in/)
      .first()
      .textContent()
      .catch(() => '');
    return Number(t?.match(/(\d+) of 8 in/)?.[1] ?? 0);
  };
  let last = -1;
  let stableSince = Date.now();
  const giveUp = Date.now() + 8 * 60_000;
  for (;;) {
    const n = await inCount();
    if (n !== last) [last, stableSince] = [n, Date.now()];
    if (n >= 7 || Date.now() - stableSince > 100_000 || Date.now() > giveUp) break;
    await desk.waitForTimeout(10_000);
  }
  console.log(`  comparison (${last} of 8 in)`);
  // The flagged offer with its source open: the supplier's own words beside the flag.
  const openWords = async (page) => {
    const words = page
      .locator('main:visible')
      .getByRole('region', { name: 'Supplier rates' })
      .locator('details summary', { hasText: 'words' })
      .first();
    // The phone layout folds the offers differently: there the evidence stays closed.
    if (await words.isVisible().catch(() => false)) await words.click({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(300);
  };
  await both(
    app,
    'launch-compare',
    quoteHref,
    {
      'rates?': { text: 'Supplier rates', closest: 'section, .panel, [role="region"]' },
      'recommended?': { text: 'Recommended:' },
      'recommendedCard?': { text: 'cheaper but leaves', closest: '.panel, section, div' },
      'noLocal?': { text: 'No local charges stated' },
      'trucking?': { text: 'trucking leg' },
      'coral?': { text: 'sea 2 times', closest: 'tr, li' },
      'meridian?': { text: 'sea 4 times', closest: 'tr, li' },
      'words?': { text: 'words', closest: 'details[open]' },
    },
    { before: openWords },
  );
  // The drafted quote (the approvals list names lanes by port code), its price, then approved and sent.
  const draftHref = await linkFrom(desk, '/app/approvals', 'RTM');
  await both(app, 'launch-draft', draftHref, {
    'title?': { text: 'Rotterdam' },
    'approve?': btn('Approve & send'),
  });
  await both(
    app,
    'launch-draft-margin',
    draftHref,
    {
      'breakdown?': card('Price breakdown'),
      'cost?': { text: 'Cost', closest: 'tr', last: true },
      'margin?': { text: '% of cost', closest: 'tr, .row' },
      'total?': row('Price to customer'),
    },
    // At 1440 a long line pushes the AED column past the panel's edge: 1680 shows it whole.
    { scrollTo: 'Price breakdown', wide: 1680 },
  );

  // Dhow Point never answered: 4 working hours on, the Procurement Officer drafts its follow-up. Before
  // the quote is sent (a sent quote stops chasing its suppliers), as in demo:check.
  console.log('  +2 days for the follow-up');
  await op.goto(`${BASE}/ops/demo`);
  await settle(op);
  await op.getByRole('region', { name: 'Controls' }).getByRole('button', { name: '+2 days' }).click();
  await op.getByRole('dialog').getByRole('button', { name: 'Advance 2 days' }).click();
  const followBy = Date.now() + 3 * 60_000;
  let followHref = null;
  while (!followHref) {
    try {
      followHref = await linkFrom(desk, '/app/approvals', 'Follow up Dhow Point');
    } catch (err) {
      if (Date.now() > followBy) throw err;
      await desk.waitForTimeout(8_000);
    }
  }
  await both(app, 'launch-followup', followHref, { 'draft?': { text: 'Dhow Point' } });

  console.log('  approving the quote');
  await desk.goto(`${BASE}${draftHref}`);
  await settle(desk);
  await desk.locator('main:visible').getByRole('button', { name: 'Approve & send' }).first().click();
  await desk
    .getByRole('dialog', { name: 'Approve & send?' })
    .getByRole('button', { name: 'Approve & send' })
    .click();
  await desk.waitForURL((u) => !u.pathname.endsWith(draftHref.split('/').pop() ?? ''), { timeout: 15_000 });
  await desk.goto(`${BASE}${draftHref}`);
  await desk
    .locator('main:visible')
    .getByText(/^Sent \d\d:\d\d$/)
    .first()
    .waitFor({ timeout: 60_000 });
  await both(app, 'launch-draft-sent', draftHref, { 'sent?': { text: 'Sent ' } });
  // launch-followup is the evidence behind scene 8's "Follow-up drafted"; it isn't shown.
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const commit = prepareApp();
  resetDatabase();
  const server = await startServer();
  let worker = null;
  const browser = await chromium.launch();
  try {
    const ctx = {};
    const app = {};
    for (const kind of Object.keys(VIEWPORTS)) {
      ctx[kind] = await browser.newContext({
        ...VIEWPORTS[kind],
        reducedMotion: 'reduce',
        colorScheme: 'dark',
      });
      app[kind] = await ctx[kind].newPage();
      await signIn(app[kind], USERS.faisal);
    }

    const opsPages = {};
    for (const kind of Object.keys(VIEWPORTS)) {
      const c = await browser.newContext({
        ...VIEWPORTS[kind],
        reducedMotion: 'reduce',
        colorScheme: 'dark',
      });
      opsPages[kind] = await c.newPage();
      await signIn(opsPages[kind], USERS.operator);
    }
    if (args.has('--advisory-only')) {
      const previous = JSON.parse(readFileSync(MANIFEST, 'utf8'));
      manifest.desktop = previous.desktop;
      manifest.phone = previous.phone;
      worker = await startWorker();
      await captureAdvisory(app, opsPages);
      writeFileSync(
        MANIFEST,
        `${JSON.stringify({ ...previous, advisoryCommit: commit, ...manifest }, null, 2)}\n`,
      );
      console.log(`Updated ${MANIFEST} (app commit ${commit})`);
      return;
    }
    if (args.has('--launch-only')) {
      const previous = JSON.parse(readFileSync(MANIFEST, 'utf8'));
      manifest.desktop = previous.desktop;
      manifest.phone = previous.phone;
      worker = await startWorker();
      await captureLaunch(app, opsPages);
      // The demo's shots keep the commit they were captured at; the launch shots record their own.
      writeFileSync(
        MANIFEST,
        `${JSON.stringify({ ...previous, launchCommit: commit, ...manifest }, null, 2)}\n`,
      );
      console.log(`Updated ${MANIFEST} (app commit ${commit})`);
      return;
    }

    console.log('Growth package');
    await both(app, 'mission', '/app', {
      'decisions?': card('Waiting for you'),
      'activity?': card('Crew activity'),
      d0: row('Quote ready: Air DXB'),
      d1: row('Weight mismatch on draft B/L'),
      d2: row("Invoice total doesn't match lines"),
      'd3?': row('Chase: commercial invoice missing'),
      'd4?': row('VAT check: tax number missing'),
      'a0?': row('Pricing Officer drafted Q-1194'),
      'a1?': row('Operations Coordinator linked'),
      'a2?': row('Documentation Officer flagged'),
      'a3?': row('Accounts Payable Officer posted'),
      'a4?': row('Procurement Officer requested'),
      'a5?': row('Chief of Staff sent'),
    });

    let pricingHref = '';
    await both(
      app,
      'pricing',
      async (page) => (pricingHref = await linkFrom(page, '/app/approvals', 'Quote ready: Air DXB')),
      // The phone folds the price breakdown, the checks and the draft into rows.
      (kind) => ({
        header: card('Air freight, Dubai'),
        title: { text: 'Air freight, Dubai' },
        received: { text: 'received 09:41' },
        request: card('Original request'),
        breakdown:
          kind === 'desktop' ? card('Price breakdown') : { text: 'Breakdown', closest: '.price-card' },
        'total?': row('Price to customer'),
        'checks?': kind === 'desktop' ? card('Checks') : row('checks passed'),
        reply: card('Draft reply'),
        options: { text: 'Doha', closest: '.seg' },
        approve: btn('Approve & send'),
      }),
    );

    // On the phone the documents' values are rows under the field (no sources panel).
    await both(
      app,
      'check',
      (page) => linkFrom(page, '/app/shipments/KCS-10342', 'Document cross-check'),
      (kind) => ({
        title: { text: '1 mismatch before the B/L is final' },
        table: kind === 'desktop' ? card('Compared fields') : card('Digits swapped'),
        weight: kind === 'desktop' ? row('Gross weight') : { text: '18,400', closest: '.cmp-m' },
        blWeight: { text: '18,400 kg' },
        flag: { text: 'Digits swapped' },
        bl:
          kind === 'desktop'
            ? { text: 'Draft Bill of Lading · From MSC', closest: '.evidence-box' }
            : { text: '18,400', closest: '.cmp-m' },
        pl:
          kind === 'desktop'
            ? { text: 'Packing list · From shipper', closest: '.evidence-box' }
            : { text: 'Packing list', closest: '.cmp-m' },
        fix: card('Correction request'),
      }),
    );

    // Desktop totals are a two-column list (label, figure): a row spans the list's width.
    await both(
      app,
      'invoice',
      (page) => linkFrom(page, '/app/invoices', 'Review INV-20931'),
      (kind) =>
        kind === 'desktop'
          ? {
              header: { text: 'Total is AED 2,150 above', closest: 'header' },
              gap: { text: 'Total is AED 2,150 above' },
              lines: { text: 'Haulage Jebel Ali', closest: '.panel' },
              subtotal: { text: 'Lines subtotal', span: 'dl' },
              correct: { text: 'Correct total', span: 'dl' },
              printed: { text: 'Printed on the invoice', span: 'dl' },
            }
          : {
              header: { text: 'Total is AED 2,150 above', closest: '.stack' },
              gap: { text: 'AED 2,150' },
              lines: { text: 'Haulage Jebel Ali', closest: '.group' },
              subtotal: { text: 'VAT 5%', closest: 'div' },
              correct: { text: 'Correct total', closest: 'div' },
              printed: { text: 'Total printed on invoice', closest: 'div' },
            },
    );

    await both(app, 'shipment', '/app/shipments/KCS-10318', {
      emails: card('Latest emails'),
      chase: { text: 'Get the commercial invoice', closest: '.next-step, .next-m' },
      chaseText: { text: 'Dear Ms. Chen', closest: '.next-draft' },
    });

    await both(app, 'procurement', (page) => linkFrom(page, '/app/quotes?view=all&q=Q-1173', 'Q-1173'), {
      partners: card('Partner rates'),
    });

    // The Sales Coordinator's check-ins for customers gone quiet (the follow-up approval's draft says
    // "sent on Saturday" for a quote sent on Sunday 25 Oct, see DECISIONS B98).
    // The English check-in (the first one is in Arabic, and the video makes no claim about Arabic).
    await both(app, 'sales', '/app/quotes/checkins', { checkin: card('Oasis Medical Supplies') });

    await both(app, 'crew', '/app/crew', {});

    console.log('Operator: Customer Service Officer chat and the morning brief');
    const ops = opsPages.desktop;
    // The simulator is the only web view of these chats. Of the first customer conversations (the
    // owner's, with the brief, is listed first), the one with the most messages fills the phone best.
    await ops.goto(`${BASE}/ops/demo/whatsapp`);
    await settle(ops);
    const contacts = await ops.evaluate(() =>
      [...document.querySelectorAll('a.wa-contact')]
        .filter((a) => !a.querySelector('.wa-contact-sub')?.textContent?.startsWith('Morning brief'))
        .map((a) => a.getAttribute('href'))
        .filter(Boolean)
        .slice(0, 10),
    );
    let customer = null;
    let most = -1;
    for (const href of contacts) {
      await ops.goto(`${BASE}${href}`);
      await settle(ops);
      const n = await ops.locator('.wa-items > *').count();
      if (n > most) [customer, most] = [href, n];
    }
    if (!customer) throw new Error('No customer conversation in the WhatsApp simulator');
    await both(opsPages, 'service', customer, {
      phone: { text: 'Business account · Customer Service', closest: '.wa-phone' },
      chat: { text: 'Business account · Customer Service', closest: '.wa-phone' },
    });

    // The brief the Chief of Staff sent at 07:30 today (seeded, 09 §1.5 "Owner brief"): the owner's
    // conversation is the simulator's default. "Send brief now" is not used: its recorded answer assumes
    // demo scenario 1 has already run.
    await both(opsPages, 'brief', '/ops/demo/whatsapp', {
      phone: { text: 'Business account · Chief of Staff', closest: '.wa-phone' },
      brief: { text: 'Good morning', closest: '.wa-brief', last: true },
      decide: { text: 'Needs a decision today', last: true },
    });

    // Approve Q-1194 before the Full switch, so the nav and the queue counts stay the same through the
    // approve scene. The worker runs the executor; it starts only now so its scans can't touch the rest.
    console.log('Approve Q-1194');
    worker = await startWorker();
    const desk = app.desktop;
    await desk.goto(`${BASE}${pricingHref}`);
    await settle(desk);
    await desk.locator('main:visible').getByRole('button', { name: 'Approve & send' }).first().click();
    await desk
      .getByRole('dialog', { name: 'Approve & send?' })
      .getByRole('button', { name: 'Approve & send' })
      .click();
    // Approving moves the queue on to the next item; the approved quote then shows when it was sent.
    await desk.waitForURL((u) => !u.pathname.endsWith(pricingHref.split('/').pop() ?? ''), {
      timeout: 15_000,
    });
    await desk.goto(`${BASE}${pricingHref}`);
    await desk
      .locator('main:visible')
      .getByText(/^Sent \d\d:\d\d$/)
      .first()
      .waitFor({ timeout: 60_000 });
    await both(app, 'approved', pricingHref, { header: card('Air freight, Dubai') });
    process.kill(-worker.pid);
    worker = null;

    console.log('Full package');
    await ops.goto(`${BASE}/ops/demo`);
    await ops.getByRole('button', { name: 'Full', exact: true, pressed: false }).click();
    await ops.getByRole('button', { name: 'Full', exact: true, pressed: true }).waitFor({ timeout: 180_000 });
    await both(app, 'cost', (page) => linkFrom(page, '/app/approvals', 'Bill AED 600 of waiting time'), {
      // The queue lists it too: the decision's own heading comes last.
      header: { text: 'Bill AED 600 of waiting time', closest: 'section', last: true },
      approve: btn('Approve & bill'),
    });
    await both(app, 'credit', (page) => linkFrom(page, '/app/customers', 'Al Barsha Spices'), {
      balance: { text: 'Balance', closest: 'dl' },
    });
    await both(app, 'tender', (page) => linkFrom(page, '/app/tenders', 'Annual sea freight tender 2027'), {
      title: { text: 'Annual sea freight tender 2027' },
      priced: { text: 'priced', closest: '.steps' },
    });
    // The Knowledge Officer's recorded answers were made after the demo scenarios had run (their input
    // includes the customer list), so a fresh seed has none: show what it answers from instead.
    await both(app, 'ask', '/app/settings/knowledge', {});

    worker = await startWorker();
    await captureLaunch(app, opsPages);

    writeFileSync(MANIFEST, `${JSON.stringify({ commit, anchor: APP_NOW, ...manifest }, null, 2)}\n`);
    console.log(`Wrote ${MANIFEST} (app commit ${commit})`);
  } finally {
    await browser.close();
    if (worker) process.kill(-worker.pid);
    if (!args.has('--keep-server')) process.kill(-server.pid);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
