import 'server-only';
import { AE } from '@marsa/core/country';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { documentDeadline } from '@marsa/core/shipments';
import { approvalsRepo, documentsRepo, organizationsRepo, shipmentsRepo, tenantsRepo } from '@marsa/db';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { buildCheckView } from './view';

// What the Document check and its X-ray both show (02 §2.7, FEATURES-WOW §3): the shipment, the compared
// documents, the check rows as a view, the pending correction request and the words around it.

export const ISSUER: Record<string, string> = {
  bill_of_lading: 'carrier',
  sea_waybill: 'carrier',
  air_waybill: 'airline',
  arrival_notice: 'carrier',
  delivery_order: 'carrier',
  commercial_invoice: 'shipper',
  packing_list: 'shipper',
  certificate_of_origin: 'shipper',
};
export const SHORT_DOC: Record<string, string> = {
  bill_of_lading: 'B/L',
  sea_waybill: 'waybill',
  air_waybill: 'AWB',
  commercial_invoice: 'invoice',
  packing_list: 'packing list',
  certificate_of_origin: 'certificate',
  arrival_notice: 'arrival notice',
  delivery_order: 'delivery order',
};

export async function loadCheck(id: string, next: string) {
  const { scope, user } = await requireAppUser(next);
  const shipmentId = await documentsRepo.shipmentOfCheck(scope, id);
  if (!shipmentId) notFound();
  const [shipment, rows, docs, pending, tenant, now] = await Promise.all([
    shipmentsRepo.getShipment(scope, shipmentId),
    documentsRepo.crossCheckRows(scope, shipmentId),
    documentsRepo.latestDocuments(scope, shipmentId),
    documentsRepo.pendingMismatchApprovals(scope, shipmentId),
    tenantsRepo.getTenant(scope),
    businessNow(scope),
  ]);
  if (!shipment) notFound();
  const timeZone = tenant.timezone;
  const customer = shipment.customerId
    ? await organizationsRepo.getOrganization(scope, shipment.customerId)
    : null;
  const approval = pending[0] ? await approvalsRepo.getApproval(scope, pending[0].id) : null;
  const view = buildCheckView(rows, docs, { shipperId: shipment.shipperId, customerId: shipment.customerId });

  const open = view.openMismatches.length;
  const suspect = view.fix?.suspect ?? null;
  // With no majority the draft is the document to correct, as the Documentation Officer decides (B54).
  const draftInMismatch = docs.find((d) => d.isDraft && view.openMismatches.some((r) => r.cells.has(d.id)));
  const suspectDoc = suspect ? docs.find((d) => d.id === suspect.id) : (draftInMismatch ?? null);
  const docWord = suspectDoc ? (SHORT_DOC[suspectDoc.docType] ?? 'document') : 'document';
  const issuer = suspectDoc ? (ISSUER[suspectDoc.docType] ?? 'sender') : 'sender';
  const draft = suspectDoc?.isDraft === true;
  const title =
    open === 0
      ? view.fieldCount > 0 && view.matchCount === view.fieldCount
        ? `All ${view.fieldCount} fields match`
        : 'Nothing to fix'
      : `${open} mismatch${open === 1 ? '' : 'es'} ${draft ? `before the ${docWord} is final` : `on ${shipment.ref}`}`;
  const deadline = documentDeadline(shipment, now);
  const urgency =
    open > 0 && deadline ? `Fix before ${shortDate(deadline.at, timeZone)} ${deadline.event}` : null;
  const container = shipment.containers[0]?.number ?? null;
  const route = [shipment.originName, shipment.destinationName].filter(Boolean).join(' → ');
  const context = [shipment.ref, customer ? displayOrganizationName(customer.name) : null, route]
    .filter(Boolean)
    .join(' · ');
  const message = approval?.payload.message as {
    to?: Array<{ email: string; name: string | null }>;
    body?: string;
  } | null;
  const toLine = message?.to?.[0]
    ? `To: ${message.to[0].name ?? message.to[0].email}${approval?.evidence.recipient ? `, ${String(approval.evidence.recipient)}` : ''}`
    : null;
  const hint =
    draft && suspectDoc?.docType === 'bill_of_lading'
      ? AE.correctionHints.draftBillOfLading
      : AE.correctionHints.default;
  // When the Documentation Officer last compared them: the newest check row.
  const checkedAt = rows.reduce<Date | null>((at, r) => (!at || r.createdAt > at ? r.createdAt : at), null);
  return {
    scope,
    checkedAt,
    user,
    shipment,
    docs,
    tenant,
    timeZone,
    customer,
    approval,
    view,
    open,
    suspect,
    suspectDoc,
    docWord,
    issuer,
    draft,
    title,
    urgency,
    container,
    route,
    context,
    message,
    toLine,
    hint,
  };
}

export type LoadedCheck = Awaited<ReturnType<typeof loadCheck>>;
