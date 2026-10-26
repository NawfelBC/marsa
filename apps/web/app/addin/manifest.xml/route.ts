import { env } from '@/lib/server';
import { manifestXml } from '../_lib/manifest';

// Served from the app so the manifest's URLs are this deployment's (APP_URL).
export function GET() {
  const version = (process.env.MARSA_VERSION || '1.0.0')
    .split('.')
    .concat(['0', '0', '0'])
    .slice(0, 4)
    .join('.');
  return new Response(manifestXml(env().APP_URL, version), {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'no-store' },
  });
}
