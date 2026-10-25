import type { BillOfLading, CommercialInvoice, PackingList, Party } from './data';

// The extraction a careful reader returns for a generated document (06 §10 shapes): every field with its
// value, a confidence and the line of the PDF's own text that shows it. Used for the demo seed's
// KCS-10342 documents, so the seeded cross-check runs on the same kind of data as a live one.

type Field = { value: unknown; confidence: number; source: { quote: string | null; page: number | null } };

const CONFIDENCE = 0.97;

/** Text pieces of the pages ("GROSS WEIGHT: 18,400.000 KGS"), split where the layout joins items. */
function pieces(pageTexts: string[]): Array<{ page: number; text: string }> {
  return pageTexts.flatMap((text, i) =>
    text
      .split(/\n| · |\s{3,}/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => ({ page: i + 1, text: t })),
  );
}

const numberForms = (n: number) => {
  const fixed = (d: number) =>
    n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return [fixed(3), fixed(2), fixed(1), fixed(0), String(n)];
};

export function extractionOf(doc: BillOfLading | PackingList | CommercialInvoice, pageTexts: string[]) {
  const all = pieces(pageTexts);
  const field = (value: unknown, ...labels: string[]): Field => {
    if (value === null || value === undefined)
      return { value: null, confidence: 1, source: { quote: null, page: null } };
    const forms = typeof value === 'number' ? numberForms(value) : [String(value)];
    const upper = (s: string) => s.toUpperCase();
    const hit =
      all.find(
        (p) =>
          forms.some((f) => upper(p.text).includes(upper(f))) &&
          labels.some((l) => upper(p.text).includes(l)),
      ) ?? all.find((p) => forms.some((f) => upper(p.text).includes(upper(f))));
    return hit
      ? { value, confidence: CONFIDENCE, source: { quote: hit.text, page: hit.page } }
      : { value, confidence: 0.9, source: { quote: null, page: 1 } };
  };
  const party = (p: Party | null, label: string) => {
    const name = field(p?.name ?? null, label);
    // A two-letter country code is no search term: the country is read from the party's own line.
    const country: Field = p ? { value: p.country, confidence: 0.95, source: name.source } : field(null);
    return { name, address: field(null), country };
  };

  switch (doc.kind) {
    case 'bill_of_lading':
      return {
        blNumber: field(doc.blNumber, 'B/L'),
        blKind: field(doc.blKind),
        isDraft: {
          value: doc.isDraft,
          confidence: CONFIDENCE,
          source: { quote: doc.isDraft ? 'DRAFT' : null, page: 1 },
        },
        carrier: field(doc.carrier),
        shipper: party(doc.shipper, 'SHIPPER'),
        consignee: party(doc.consignee, 'CONSIGNEE'),
        notifyParty: party(doc.notify, 'NOTIFY'),
        vessel: field(doc.vessel, 'VESSEL'),
        voyage: field(doc.voyage, 'VOYAGE'),
        portOfLoading: field(doc.portOfLoading.toUpperCase(), 'LOADING'),
        portOfDischarge: field(doc.portOfDischarge.toUpperCase(), 'DISCHARGE'),
        placeOfReceipt: field(null),
        placeOfDelivery: field(null),
        containers: doc.containers.map((c) => ({
          number: field(c.number, 'CONTAINER'),
          seal: field(c.seal, 'SEAL'),
          type: field(c.type),
          packages: field(c.packages),
          grossWeightKg: field(c.grossWeightKg, 'CONTAINER'),
          volumeCbm: field(null),
        })),
        packagesTotal: field(doc.packagesTotal, doc.packageType),
        packageType: field(doc.packageType),
        grossWeightKgTotal: field(doc.grossWeightKgTotal, 'GROSS WEIGHT'),
        volumeCbmTotal: field(doc.volumeCbmTotal, 'MEASUREMENT'),
        goodsDescription: field(doc.goodsDescription.toUpperCase()),
        hsCodes: doc.hsCodes.map((h) => field(h, 'HS')),
        freightTerms: field(doc.freightTerms),
        issueDate: field(doc.issueDate),
        onBoardDate: field(doc.onBoardDate),
        numberOfOriginals: field(doc.originals, 'ORIGINALS'),
        notes: null,
      };
    case 'packing_list':
      return {
        reference: field(doc.reference, 'REF'),
        date: field(doc.date),
        shipper: party(doc.shipper, 'EXPORTER'),
        consignee: party(doc.consignee, 'BUYER'),
        packages: doc.packages.map((p) => ({
          marks: field(p.marks),
          type: field(p.type),
          count: field(p.count),
          netWeightKg: field(p.netWeightKg),
          grossWeightKg: field(p.grossWeightKg),
          dimensionsCm: { l: field(null), w: field(null), h: field(null) },
        })),
        totals: {
          packages: field(doc.totals.packages, 'BUNDLES', 'PACKAGES'),
          netWeightKg: field(doc.totals.netWeightKg, 'NET WEIGHT'),
          grossWeightKg: field(doc.totals.grossWeightKg, 'GROSS WEIGHT'),
          volumeCbm: field(doc.totals.volumeCbm, 'VOLUME'),
        },
        containerNumbers: doc.containerNumbers.map((c) => field(c, 'CONTAINER')),
        sealNumbers: doc.sealNumbers.map((s) => field(s, 'SEAL')),
        portOfLoading: field(doc.ports?.portOfLoading.toUpperCase() ?? null, 'LOADING'),
        portOfDischarge: field(doc.ports?.portOfDischarge.toUpperCase() ?? null, 'DISCHARGE'),
        notes: null,
      };
    case 'commercial_invoice':
      return {
        invoiceNumber: field(doc.invoiceNumber),
        invoiceDate: field(doc.invoiceDate),
        seller: party(doc.seller, 'SELLER'),
        buyer: party(doc.buyer, 'BUYER'),
        consignee: party(null, 'CONSIGNEE'),
        notifyParty: party(doc.shipping?.notify ?? null, 'NOTIFY'),
        vessel: field(doc.shipping?.vessel ?? null),
        portOfLoading: field(doc.shipping?.portOfLoading ?? null),
        portOfDischarge: field(doc.shipping?.portOfDischarge ?? null),
        currency: field(doc.currency),
        incoterm: field(doc.incoterm),
        lines: doc.lines.map((l) => ({
          description: field(l.description),
          hsCode: field(l.hsCode),
          quantity: field(l.quantity),
          unit: field(l.unit),
          unitPrice: field(l.unitPrice),
          amount: field(l.amount),
          countryOfOrigin: field(l.countryOfOrigin),
        })),
        subtotal: field(doc.subtotal, 'SUBTOTAL'),
        freight: field(doc.freight || null, 'FREIGHT'),
        insurance: field(doc.insurance || null, 'INSURANCE'),
        total: field(doc.total, 'TOTAL'),
        packagesTotal: field(doc.packagesTotal, 'PACKAGES'),
        grossWeightKg: field(doc.grossWeightKg, 'GROSS'),
        netWeightKg: field(doc.netWeightKg, 'NET'),
        notes: null,
      };
  }
}
