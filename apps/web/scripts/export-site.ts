// The marketing site as static files (docs/DEPLOY.md, "The marketing site"): fetches its pages from a
// running production server whose MARKETING_URL is set, copies Next's built files and public/ beside
// them, checks every file and link the pages use is there, and writes staticwebapp.config.json.
//
//   node scripts/export-site.ts [--from http://127.0.0.1:3000] [--out .site]
//
// Run from apps/web, where .next/static and public/ are. Plain Node (type stripping), no build: the Deploy
// workflow runs it inside the web image it just built.
import { cpSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { originOf } from '../lib/security-headers.ts';
import { SITE_PAGES } from '../lib/site-pages.ts';
import {
  assetPaths,
  inlineScripts,
  linkPaths,
  pageFile,
  scriptHash,
  siteConfig,
  withoutNonces,
} from '../lib/static-site.ts';

const { values } = parseArgs({
  options: {
    from: { type: 'string', default: 'http://127.0.0.1:3000' },
    out: { type: 'string', default: '.site' },
  },
});
const from = values.from;
const out = values.out;

async function get(path: string, status = 200): Promise<Response> {
  const res = await fetch(new URL(path, from), { redirect: 'manual' });
  if (res.status !== status) throw new Error(`${path} answered ${res.status}, expected ${status}`);
  return res;
}

function write(path: string, body: string | Uint8Array): void {
  const file = join(out, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

async function main(): Promise<void> {
  // robots.txt names the sitemap only on the marketing host: the proof the server renders that site.
  const robots = await (await get('/robots.txt')).text();
  const sitemap = /^Sitemap:\s*(\S+)/m.exec(robots)?.[1];
  if (!sitemap)
    throw new Error(
      'The server does not serve the marketing site: set MARKETING_URL (and APP_URL to another host).',
    );
  const siteOrigin = new URL(sitemap).origin;
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error('APP_URL is not set: the config sends the app paths there.');

  rmSync(out, { recursive: true, force: true });
  cpSync('public', out, { recursive: true });
  cpSync('.next/static', join(out, '_next/static'), { recursive: true });
  write('robots.txt', robots);

  const pages = new Map<string, string>();
  for (const { path } of SITE_PAGES) pages.set(pageFile(path), await (await get(path)).text());
  pages.set('404.html', await (await get('/marsa-static-export-missing-page', 404)).text());

  for (const path of ['/sitemap.xml', '/manifest.webmanifest', '/favicon.ico']) {
    write(path, new Uint8Array(await (await get(path)).arrayBuffer()));
  }

  const hashes = new Set<string>();
  const sitePaths = new Set(SITE_PAGES.map((page) => page.path));
  for (const [file, html] of pages) {
    for (const script of inlineScripts(html)) hashes.add(scriptHash(script));
    for (const path of linkPaths(html, siteOrigin)) {
      if (!sitePaths.has(path))
        throw new Error(`${file} links to ${path}, which the static site does not have`);
    }
    for (const path of assetPaths(html, siteOrigin)) {
      if (existsSync(join(out, path))) continue;
      // Next's own files must come from the build copied above: a miss means another build is running.
      if (path.startsWith('/_next/')) throw new Error(`${file} uses ${path}, which is not in .next/static`);
      write(path, new Uint8Array(await (await get(path)).arrayBuffer()));
    }
    write(file, withoutNonces(html));
  }

  const config = siteConfig({
    pages: [...sitePaths],
    scriptHashes: [...hashes].sort(),
    appUrl,
    imageOrigin: originOf(process.env.SITE_FOUNDER_PHOTO_URL),
  });
  write('staticwebapp.config.json', `${JSON.stringify(config, null, 2)}\n`);
  const size = statSync(join(out, 'index.html')).size;
  process.stdout.write(
    `Exported ${pages.size} pages for ${siteOrigin} into ${out} (${hashes.size} inline scripts, index ${size} bytes)\n`,
  );
}

main().catch((err: unknown) => {
  process.stderr.write(`export-site: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
