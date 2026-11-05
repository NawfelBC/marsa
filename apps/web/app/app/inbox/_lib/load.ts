import 'server-only';
import { extractedFields } from '@marsa/core/doc-fields';
import { documentTitle } from '@marsa/core/shipments';
import { startOfLocalDay } from '@marsa/core/time';
import { inboxRepo, mailSyncRepo, shipmentViewsRepo, type TenantDb } from '@marsa/db';
import type { InboxQuery } from './list-query';
import type { MessageFacts } from './view';

// What both inbox pages read: the list with its figures, and the open message with its work.

/** Rows per page: a working day's mail fills several, and the list scrolls beside the open message. */
export const INBOX_PAGE_SIZE = 25;
/** "Read from the document": the first fields, as the design shows four. */
const FIELDS_SHOWN = 6;

type Work = inboxRepo.MessageWork;

function workFacts(work: Work): MessageFacts['work'] {
  return {
    quote: work.quote,
    invoice: work.invoice,
    repliedAt: work.repliedAt,
    rates: work.rates,
    documents: work.documents.map((d) => ({
      docType: d.docType,
      title: documentTitle(d.docType, d.isDraft, 'document'),
    })),
  };
}

export function rowFacts(r: inboxRepo.InboxRow): MessageFacts {
  return {
    channel: r.channel,
    status: r.status,
    classification: r.classification,
    processingError: r.processingError,
    crewOff: r.processingError === mailSyncRepo.CREW_OFF_NOTE,
    ignoredReason: r.ignoredReason,
    conversationState: r.conversationState,
    shipmentRef: r.shipmentRef,
    linkMethod: r.linkMethod,
    attachments: r.attachments,
    work: workFacts(r.work),
  };
}

export async function loadInbox(scope: TenantDb, query: InboxQuery, now: Date, timeZone: string) {
  const [list, counts] = await Promise.all([
    inboxRepo.listInbox(scope, { view: query.view, page: query.page, pageSize: INBOX_PAGE_SIZE }),
    inboxRepo.inboxCounts(scope, { since: startOfLocalDay(now, timeZone) }),
  ]);
  return { list, counts };
}

export type InboxData = Awaited<ReturnType<typeof loadInbox>>;

/** The open message: what it says, what the crew did with it, where it could go, its shipment's state. */
export async function loadMessage(scope: TenantDb, id: string, now: Date, timeZone: string) {
  const m = await inboxRepo.messageDetail(scope, id);
  if (!m) return null;
  const [work, candidates, shipment] = await Promise.all([
    inboxRepo
      .messageWork(scope, [m])
      .then(
        (w) => w.get(m.id) ?? { quote: null, documents: [], invoice: null, repliedAt: null, rates: null },
      ),
    inboxRepo.linkCandidates(scope, {
      organizationId: m.organizationId,
      since: new Date(now.getTime() - 90 * 86_400_000),
    }),
    // By id: a closed or cancelled shipment still shows its state.
    m.shipmentId
      ? shipmentViewsRepo.rowsOf(scope, [m.shipmentId], { now, timeZone }).then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
  ]);
  const facts: MessageFacts = {
    channel: m.channel,
    status: m.status,
    classification: m.classification,
    processingError: m.processingError,
    crewOff: m.processingError === mailSyncRepo.CREW_OFF_NOTE,
    ignoredReason: m.ignoredReason,
    conversationState: m.conversationState,
    shipmentRef: m.shipmentRef,
    linkMethod: m.linkMethod,
    attachments: m.attachments.length,
    work: workFacts(work),
  };
  // The first document that has fields read from it.
  const read = work.documents
    .map((d) => ({ doc: d, fields: extractedFields(d.extracted).filter((f) => !f.unclear) }))
    .find((d) => d.fields.length > 0);
  const readByFile = new Map(
    work.documents.map((d) => [d.fileId, documentTitle(d.docType, d.isDraft, 'Document')]),
  );
  return {
    m,
    facts,
    work,
    candidates,
    shipment,
    readByFile,
    fields: read
      ? read.fields.slice(0, FIELDS_SHOWN).map((f) => ({
          label: f.label.split(' · ').at(-1) ?? f.label,
          value: f.value,
        }))
      : [],
    /** Every value read, for the highlights in the email's text. */
    values: read ? read.fields.map((f) => f.value) : [],
  };
}

export type MessageData = NonNullable<Awaited<ReturnType<typeof loadMessage>>>;
