// Renders every design/screens/*.dc.html into reference PNGs (design/IMPLEMENTATION.md §2), in both
// themes. The design files are written for a canvas runtime that is not in the repo; this script stands in
// for it: it evaluates each file's `Component` class with a tiny DCLogic shim, fills the {{holes}}, resolves
// <sc-if> branches, repeats <sc-for> lists and unwraps the canvas tags. Fonts come from the self-hosted Geist files, never the
// network, so the references match what the app renders.
//
// Usage: pnpm design:render [--only Main,PhoneHome] [--theme light|dark]
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

// The repo root (the script runs as CommonJS under tsx, so there is no import.meta).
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
const SCREENS = join(ROOT, 'design/screens');
const OUT = join(ROOT, 'design/reference');
const FONTS = join(ROOT, 'apps/web/app/fonts');

type Theme = 'light' | 'dark';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const FONT_CSS = `
@font-face{font-family:'Geist';src:url('${pathToFileURL(join(FONTS, 'geist-wght.woff2')).href}') format('woff2');font-weight:100 900;font-style:normal}
@font-face{font-family:'Geist Mono';src:url('${pathToFileURL(join(FONTS, 'geist-mono-wght.woff2')).href}') format('woff2');font-weight:100 900;font-style:normal}
`;

/** Runs in the page: turns the canvas markup into plain HTML for one theme. Returns the preview size. */
function expand({ theme, fontCss }: { theme: Theme; fontCss: string }): { width: number; height: number } {
  const script = document.querySelector('script[type="text/x-dc"]');
  if (!script) throw new Error('no x-dc script');
  const declared = JSON.parse(script.getAttribute('data-props') ?? '{}') as Record<
    string,
    { default?: unknown; width?: number; height?: number }
  >;
  const props: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(declared)) {
    if (!key.startsWith('$')) props[key] = spec.default;
  }
  if ('theme' in props) props.theme = theme;

  class DCLogic {
    props: Record<string, unknown>;
    state: Record<string, unknown>;
    constructor(p: Record<string, unknown>) {
      this.props = p;
      this.state = {};
    }
    setState(): void {}
  }
  const Component = new Function('DCLogic', `${script.textContent ?? ''}; return Component;`)(
    DCLogic,
  ) as new (p: Record<string, unknown>) => { renderVals(): Record<string, unknown> };
  const vals = new Component(props).renderVals();

  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  // `scope` holds the <sc-for> loop variables, which shadow the component's values.
  type Scope = Record<string, unknown>;
  const lookup = (path: string, scope: Scope): unknown => {
    if (path === 'true') return true;
    if (path === 'false') return false;
    const [head = '', ...rest] = path.split('.');
    let v: unknown = head in scope ? scope[head] : (vals as Scope)[head];
    for (const part of rest) v = (v as Scope | undefined)?.[part];
    return v;
  };
  const fill = (s: string, scope: Scope): string =>
    s.replace(HOLE, (_, p: string) => String(lookup(p, scope) ?? ''));

  const walk = (node: Node, scope: Scope = {}): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent && HOLE.test(node.textContent)) node.textContent = fill(node.textContent, scope);
      HOLE.lastIndex = 0;
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.tagName === 'SC-IF') {
      const m = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(node.getAttribute('value') ?? '');
      if (m && lookup(m[1] ?? '', scope)) {
        for (const child of [...node.childNodes]) walk(child, scope);
        node.replaceWith(...node.childNodes);
      } else {
        node.remove();
      }
      return;
    }
    if (node.tagName === 'SC-FOR') {
      const m = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(node.getAttribute('list') ?? '');
      const list = m ? lookup(m[1] ?? '', scope) : undefined;
      const as = node.getAttribute('as') ?? 'item';
      const copies: Node[] = [];
      for (const [index, item] of (Array.isArray(list) ? list : []).entries()) {
        for (const child of node.childNodes) {
          const copy = child.cloneNode(true);
          const holder = document.createElement('div');
          holder.append(copy);
          walk(copy, { ...scope, [as]: item, index });
          copies.push(...holder.childNodes);
        }
      }
      node.replaceWith(...copies);
      return;
    }
    for (const attr of [...node.attributes]) {
      if (attr.name === 'hint-placeholder-val') {
        node.removeAttribute(attr.name);
        continue;
      }
      const whole = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(attr.value);
      if (whole && typeof lookup(whole[1] ?? '', scope) === 'function') {
        node.removeAttribute(attr.name);
        continue;
      }
      if (attr.value.includes('{{')) node.setAttribute(attr.name, fill(attr.value, scope));
    }
    for (const child of [...node.childNodes]) walk(child, scope);
  };

  const root = document.querySelector('x-dc');
  if (!root) throw new Error('no x-dc root');
  for (const helmet of [...root.querySelectorAll('helmet')]) {
    for (const child of [...helmet.children]) {
      // Google Fonts would need the network; the @font-face below serves the same families locally.
      if (child.tagName === 'LINK' && (child.getAttribute('href') ?? '').includes('fonts.googleapis'))
        continue;
      document.head.append(child);
    }
    helmet.remove();
  }
  const style = document.createElement('style');
  style.textContent = fontCss;
  document.head.prepend(style);
  walk(root);
  root.replaceWith(...root.childNodes);
  script.remove();

  const preview = declared.$preview ?? {};
  return { width: preview.width ?? 1440, height: preview.height ?? 900 };
}

async function main(): Promise<void> {
  const only = arg('only')?.split(',');
  const themes: Theme[] = arg('theme') ? [arg('theme') as Theme] : ['light', 'dark'];
  const files = readdirSync(SCREENS)
    .filter((f) => f.endsWith('.dc.html'))
    .filter((f) => !only || only.includes(f.replace('.dc.html', '')))
    .sort();
  mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch();
  try {
    for (const file of files) {
      const name = file.replace('.dc.html', '');
      for (const theme of themes) {
        // Size the page from the file's own $preview before loading it, so media queries see the real width.
        const probe = await browser.newPage();
        await probe.route(/^(?!file:)/, (r) => r.abort());
        await probe.goto(pathToFileURL(join(SCREENS, file)).href);
        const size = await probe.evaluate(() => {
          const s = document.querySelector('script[type="text/x-dc"]');
          const p = JSON.parse(s?.getAttribute('data-props') ?? '{}') as {
            $preview?: { width?: number; height?: number };
          };
          return { width: p.$preview?.width ?? 1440, height: p.$preview?.height ?? 900 };
        });
        await probe.close();

        const phone = size.width <= 390 && name.startsWith('Phone');
        const context = await browser.newContext({
          viewport: size,
          deviceScaleFactor: phone ? 2 : 1,
          colorScheme: theme,
          // Animated designs (Live, Replay, X-ray, the globe) are compared at their final frame (FEATURES-WOW §10).
          reducedMotion: 'reduce',
        });
        const page = await context.newPage();
        // tsx keeps function names with an injected __name helper, which the page does not have.
        await page.addInitScript('globalThis.__name = (f) => f');
        await page.route(/^(?!file:)/, (r) => r.abort());
        await page.goto(pathToFileURL(join(SCREENS, file)).href);
        await page.evaluate(expand, { theme, fontCss: FONT_CSS });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.screenshot({
          path: join(OUT, `${name}.${theme}.png`),
          fullPage: true,
          animations: 'disabled',
        });
        await context.close();
        process.stdout.write(`${name}.${theme}.png\n`);
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
