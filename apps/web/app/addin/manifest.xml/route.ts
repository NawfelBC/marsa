import { env } from '@/lib/server';
import { manifestVersion, manifestXml } from '../_lib/manifest';

// Served from the app so the manifest's URLs are this deployment's (APP_URL).
export function GET() {
  return new Response(manifestXml(env().APP_URL, manifestVersion(process.env.MARSA_VERSION)), {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'no-store' },
  });
}
