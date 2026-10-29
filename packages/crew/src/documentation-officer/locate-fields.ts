import { callAi, type LlmFile } from '@marsa/ai';
import { evidenceQuotes, fromModelBox, MIN_BOX_CONFIDENCE, type FieldLocations } from '@marsa/core/xray';
import { documentsRepo } from '@marsa/db';
import { locateInPdf, type PreparedFile } from '@marsa/integrations';
import type { DocumentationDeps } from './extract-file';

// Document X-ray (FEATURES-WOW §3): where each field the crew read sits on its page. The PDF's own text
// layer gives exact boxes for free; only quotes on pages without one (scans, photos) go to the model,
// whose boxes are kept only above MIN_BOX_CONFIDENCE. Best effort: a failure here never fails the read,
// the viewer then says "location not found".

export async function locateFields(
  deps: DocumentationDeps,
  input: {
    doc: documentsRepo.DocumentRow;
    pre: PreparedFile;
    /** The stored file, for its text layer. */
    bytes: Uint8Array;
    llmFile: LlmFile;
    ctx: { tenantId: string; traceId: string; crewRoleKey: 'documentation_officer'; anchor: Date | null };
    organizationId: string | null;
  },
): Promise<FieldLocations> {
  const { doc, pre } = input;
  if (pre.kind !== 'pdf' && pre.kind !== 'image') return {};
  const quotes = evidenceQuotes(doc.extracted);
  if (quotes.length === 0) return {};
  const start = doc.pageStart ?? 1;
  const end = doc.pageEnd ?? pre.pageCount;
  const locations: FieldLocations = {};

  let textPages = new Set<number>();
  if (pre.kind === 'pdf') {
    try {
      const found = await locateInPdf(
        input.bytes,
        quotes.map((q) => ({ key: q.quote, text: q.quote, page: q.page })),
        { start, end },
      );
      for (const [key, box] of found.boxes) locations[key] = box;
      textPages = new Set(found.pages.filter((p) => p.hasText).map((p) => p.page));
    } catch (error) {
      deps.log?.warn({ event: 'document.text_layer_unreadable', documentId: doc.id, err: error });
    }
  }

  // A quote on a page with text that the text layer could not find is not on the page as written; the
  // model would only guess. Ask it about quotes whose page is a scan (or unknown on a scanned file).
  const scanned = (page: number | null) =>
    page === null ? textPages.size === 0 : page >= start && page <= end && !textPages.has(page);
  const ask = quotes.filter((q) => !locations[q.quote] && scanned(q.page)).slice(0, 40);
  if (ask.length > 0) {
    const answer = await callAi(deps.ai, {
      ctx: input.ctx,
      promptKey: 'document.locate_fields',
      input: {
        docType: doc.docType,
        fields: ask.map((q, i) => ({ key: String(i), quote: q.quote, page: q.page })),
      },
      files: [{ ...input.llmFile, pageRange: [start, end] }],
      subject: { type: 'document', id: doc.id },
      jobId: deps.jobId,
      memoryScope: { organizationId: input.organizationId, docType: doc.docType },
    });
    if (answer.ok) {
      for (const f of answer.data.fields) {
        const q = ask[Number(f.key)];
        const box = f.box ? fromModelBox(f.box) : null;
        if (!q || !box || f.confidence < MIN_BOX_CONFIDENCE) continue;
        const page = f.page ?? q.page ?? start;
        if (page < start || page > end) continue;
        locations[q.quote] = { page, box, source: 'model', confidence: f.confidence };
      }
    } else {
      deps.log?.warn({ event: 'document.locate_failed', documentId: doc.id, error: answer.error.message });
    }
  }

  if (Object.keys(locations).length > 0)
    await documentsRepo.saveFieldLocations(deps.scope, doc.id, locations);
  return locations;
}
