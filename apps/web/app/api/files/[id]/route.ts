import { filesRepo, tenantsRepo } from '@marsa/db';
import { committedFixture } from '@marsa/fixtures/committed-file';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { tracedRoute, withRequestContext } from '@/lib/request-context';
import { samplePdf } from '@/lib/sample-pdf';
import { storage } from '@/lib/server';
import { getCurrentUser, scopeFor } from '@/lib/session';

// Authenticated file download (02 §2.6): the file must belong to the signed-in user's tenant (or the
// tenant an operator is viewing); anything else is a 404, never a hint that it exists.

const INLINE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

function handle(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRequestContext(async () => {
    const user = await getCurrentUser();
    if (!user || !user.tenantId || user.role === 'operator') return notFound();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return notFound();
    const scope = await scopeFor(user);
    const file = await filesRepo.getFile(scope, id);
    if (!file) return notFound();
    let object = await storage().get(file.storageKey);
    if (!object) {
      // Demo documents have no original file: serve the sample placeholder for their type.
      const tenant = await tenantsRepo.getTenant(scope);
      if (!tenant.isDemo) return notFound();
      // Some demo documents are committed fixture PDFs (the X-ray shows their real pages).
      const fixture = await committedFixture(file.storageKey);
      const kind = (file.docType ?? 'document').replace(/_/g, ' ');
      object = {
        bytes: fixture ?? samplePdf(`Sample ${kind}`, file.filename),
        contentType: 'application/pdf',
      };
    }
    // Only types a browser shows safely are inline; anything else (HTML, SVG, scripts in attachments)
    // downloads, and the sandbox policy stops a document from running on the app origin.
    const inline = INLINE_TYPES.has(object.contentType);
    const ascii = file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return new Response(object.bytes as BodyInit, {
      headers: {
        'content-type': inline ? object.contentType : 'application/octet-stream',
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        // Framed by Marsa's own pages only. A PDF is not sandboxed (browsers refuse to show a PDF in a
        // sandbox; their viewer runs nothing from the file on this origin); anything else is.
        'content-security-policy':
          object.contentType === 'application/pdf'
            ? "default-src 'none'; frame-ancestors 'self'"
            : "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'",
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
      },
    });
  });
}

export const GET = tracedRoute(handle);
