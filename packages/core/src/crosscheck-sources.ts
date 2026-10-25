import type { CrossField, CrossSource, SourceValue } from './crosscheck';

// Turns a stored extraction (06 §10: every field is { value, confidence, source }) or the shipment record
// into a cross-check source. Shapes are read structurally, so core stays free of the AI schemas.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function at(data: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((o, k) => (Array.isArray(o) ? o[Number(k)] : isObj(o) ? o[k] : undefined), data);
}

/** One extracted field, or undefined when the document does not show it. */
function field(data: unknown, path: string): SourceValue | undefined {
  const f = at(data, path);
  if (!isObj(f) || f.value === null || f.value === undefined || f.value === '') return undefined;
  const source = isObj(f.source)
    ? {
        page: typeof f.source.page === 'number' ? f.source.page : null,
        quote: typeof f.source.quote === 'string' ? f.source.quote : null,
      }
    : undefined;
  return {
    value: f.value,
    confidence: typeof f.confidence === 'number' ? f.confidence : 0,
    path,
    ...(source ? { source } : {}),
  };
}

/** A list of extracted fields (or of rows holding one) as one value; its confidence is the lowest. */
function list(data: unknown, path: string, inner?: string): SourceValue | undefined {
  const rows = at(data, path);
  if (!Array.isArray(rows)) return undefined;
  const fields = rows
    .map((r) => field(inner ? r : { x: r }, inner ?? 'x'))
    .filter((f): f is SourceValue => !!f);
  if (fields.length === 0) return undefined;
  const first = fields[0]!.source;
  // A list is corrected value by value, not as one: no path.
  return {
    value: fields.map((f) => f.value),
    confidence: Math.min(...fields.map((f) => f.confidence)),
    ...(first ? { source: first } : {}),
  };
}

/** The one value all lines share ("AE" on every line), else nothing to compare. */
function common(v: SourceValue | undefined): SourceValue | undefined {
  if (!v || !Array.isArray(v.value)) return v;
  const distinct = [...new Set(v.value.map((x) => String(x).trim().toUpperCase()))];
  return distinct.length === 1 ? { ...v, value: v.value[0] } : undefined;
}

/** Descriptions of all lines joined, so containment still finds the B/L wording. */
function joined(v: SourceValue | undefined): SourceValue | undefined {
  return v && Array.isArray(v.value) ? { ...v, value: v.value.map(String).join('; ') } : v;
}

const or = (...vs: Array<SourceValue | undefined>) => vs.find((v) => v !== undefined);

/** Containers with their seals where the document shows them: [{ number, seal }]. */
function containersWithSeals(
  numbers: SourceValue | undefined,
  seals: SourceValue | undefined,
): SourceValue | undefined {
  if (!numbers || !Array.isArray(numbers.value)) return numbers;
  const sealList = Array.isArray(seals?.value) ? seals.value : [];
  return { ...numbers, value: numbers.value.map((n, i) => ({ number: n, seal: sealList[i] ?? null })) };
}

/** A package count with its unit ("bundles"), when the document names one. */
function withUnit(count: SourceValue | undefined, unit: SourceValue | undefined): SourceValue | undefined {
  return count && typeof unit?.value === 'string' ? { ...count, unit: unit.value.toLowerCase() } : count;
}

function valuesFor(docType: string, d: unknown): Partial<Record<CrossField, SourceValue | undefined>> {
  switch (docType) {
    case 'bill_of_lading':
    case 'sea_waybill':
      return {
        shipper: field(d, 'shipper.name'),
        consignee: field(d, 'consignee.name'),
        notify_party: field(d, 'notifyParty.name'),
        containers: containersWithSeals(list(d, 'containers', 'number'), list(d, 'containers', 'seal')),
        packages: withUnit(field(d, 'packagesTotal'), field(d, 'packageType')),
        gross_weight: field(d, 'grossWeightKgTotal'),
        volume: field(d, 'volumeCbmTotal'),
        description: field(d, 'goodsDescription'),
        hs_code: list(d, 'hsCodes'),
        port_of_loading: field(d, 'portOfLoading'),
        port_of_discharge: field(d, 'portOfDischarge'),
        vessel: field(d, 'vessel'),
        bl_number: field(d, 'blNumber'),
      };
    case 'air_waybill':
      return {
        shipper: field(d, 'shipper.name'),
        consignee: field(d, 'consignee.name'),
        packages: field(d, 'pieces'),
        gross_weight: field(d, 'grossWeightKg'),
        description: field(d, 'natureOfGoods'),
        port_of_loading: field(d, 'airportOfDeparture'),
        port_of_discharge: field(d, 'airportOfDestination'),
      };
    case 'commercial_invoice':
      return {
        shipper: field(d, 'seller.name'),
        consignee: or(field(d, 'consignee.name'), field(d, 'buyer.name')),
        notify_party: field(d, 'notifyParty.name'),
        packages: withUnit(field(d, 'packagesTotal'), field(d, 'lines.0.unit')),
        gross_weight: field(d, 'grossWeightKg'),
        net_weight: field(d, 'netWeightKg'),
        description: joined(list(d, 'lines', 'description')),
        hs_code: list(d, 'lines', 'hsCode'),
        country_of_origin: common(list(d, 'lines', 'countryOfOrigin')),
        invoice_reference: field(d, 'invoiceNumber'),
        port_of_loading: field(d, 'portOfLoading'),
        port_of_discharge: field(d, 'portOfDischarge'),
        vessel: field(d, 'vessel'),
        incoterm: field(d, 'incoterm'),
        currency: field(d, 'currency'),
      };
    case 'packing_list':
      return {
        shipper: field(d, 'shipper.name'),
        consignee: field(d, 'consignee.name'),
        containers: containersWithSeals(list(d, 'containerNumbers'), list(d, 'sealNumbers')),
        packages: withUnit(field(d, 'totals.packages'), field(d, 'packages.0.type')),
        gross_weight: field(d, 'totals.grossWeightKg'),
        net_weight: field(d, 'totals.netWeightKg'),
        volume: field(d, 'totals.volumeCbm'),
        port_of_loading: field(d, 'portOfLoading'),
        port_of_discharge: field(d, 'portOfDischarge'),
      };
    case 'certificate_of_origin':
      return {
        shipper: field(d, 'exporter.name'),
        consignee: field(d, 'consignee.name'),
        country_of_origin: field(d, 'countryOfOrigin'),
        hs_code: list(d, 'goods', 'hsCode'),
        description: joined(list(d, 'goods', 'description')),
        invoice_reference: field(d, 'invoiceReference'),
      };
    case 'arrival_notice':
      return {
        consignee: field(d, 'consignee.name'),
        containers: containersWithSeals(list(d, 'containers', 'number'), list(d, 'containers', 'seal')),
        port_of_discharge: field(d, 'portOfDischarge'),
        vessel: field(d, 'vessel'),
        bl_number: field(d, 'blNumber'),
      };
    case 'delivery_order':
      return { containers: list(d, 'containers'), bl_number: field(d, 'blNumber') };
    default:
      return {};
  }
}

const strip = (values: Partial<Record<CrossField, SourceValue | undefined>>): CrossSource['values'] =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as CrossSource['values'];

/** Document types the cross-check reads (06 §10 extraction schemas). */
export const COMPARED_TYPES = [
  'bill_of_lading',
  'sea_waybill',
  'air_waybill',
  'commercial_invoice',
  'packing_list',
  'certificate_of_origin',
  'arrival_notice',
  'delivery_order',
] as const;

export const DOC_LABELS: Record<string, string> = {
  bill_of_lading: 'Bill of Lading',
  sea_waybill: 'Sea waybill',
  air_waybill: 'Air waybill',
  commercial_invoice: 'Commercial invoice',
  packing_list: 'Packing list',
  certificate_of_origin: 'Certificate of origin',
  arrival_notice: 'Arrival notice',
  delivery_order: 'Delivery order',
};

export function documentLabel(docType: string, isDraft: boolean): string {
  const base = DOC_LABELS[docType] ?? docType.replace(/_/g, ' ');
  return isDraft ? `Draft ${base}` : base;
}

/** A document's extraction as a cross-check source. */
export function sourceFromExtraction(doc: {
  id: string;
  docType: string;
  isDraft: boolean;
  extracted: unknown;
}): CrossSource {
  return {
    documentId: doc.id,
    docType: doc.docType,
    label: documentLabel(doc.docType, doc.isDraft),
    isDraft: doc.isDraft,
    values: strip(valuesFor(doc.docType, doc.extracted)),
  };
}

/**
 * The shipment record as a source: only what people set at booking (containers, ports, incoterm). Booked
 * weights and volumes are estimates, and the B/L number is often filled from the B/L itself, so they
 * never take part (DECISIONS B53).
 */
export function sourceFromShipment(s: {
  containers: Array<{ number: string }>;
  originCode: string | null;
  destinationCode: string | null;
  incoterm: string | null;
}): CrossSource {
  const known = (value: unknown): SourceValue | undefined =>
    value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
      ? undefined
      : { value, confidence: 1 };
  return {
    documentId: null,
    docType: 'shipment',
    label: 'Shipment record',
    values: strip({
      containers: known(s.containers.map((c) => c.number)),
      port_of_loading: known(s.originCode),
      port_of_discharge: known(s.destinationCode),
      incoterm: known(s.incoterm),
    }),
  };
}

/** Paths of values read below the review threshold (06 §8.3: not used until a person confirms them). */
export function unclearPaths(data: unknown, below = 0.6, path: string[] = []): string[] {
  if (data && typeof data === 'object' && !Array.isArray(data) && 'value' in data && 'confidence' in data) {
    const f = data as { value: unknown; confidence: unknown };
    return f.value !== null && typeof f.confidence === 'number' && f.confidence < below
      ? [path.join('.')]
      : [];
  }
  if (Array.isArray(data)) return data.flatMap((d, i) => unclearPaths(d, below, [...path, String(i)]));
  if (data && typeof data === 'object') {
    return Object.entries(data).flatMap(([k, v]) => unclearPaths(v, below, [...path, k]));
  }
  return [];
}
