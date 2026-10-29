import { z } from 'zod';
import { F } from './common';

// Shipping documents (06-ai-layer §10): identification and splitting, one extraction schema per document
// type, and the correction request drafted after a failed cross-check. Every extracted field carries its
// evidence (value, confidence, the quote and page it came from).

export const DOC_TYPES = [
  'bill_of_lading',
  'sea_waybill',
  'air_waybill',
  'commercial_invoice',
  'packing_list',
  'certificate_of_origin',
  'arrival_notice',
  'delivery_order',
  'booking_confirmation',
  'shipping_instructions',
  'export_declaration',
  'permit',
  'insurance_certificate',
  'road_consignment_note',
  'supplier_invoice',
  'customer_invoice',
  'rate_sheet',
  'tender',
  'rate_reply',
  'other',
] as const;
export const DocType = z.enum(DOC_TYPES);
export type DocType = z.infer<typeof DocType>;

// ---------- document.identify_type ----------

export const DocumentIdentifyInput = z.object({
  filename: z.string(),
  emailSubject: z.string().nullable(),
  pageCount: z.number().int().min(1),
});

export const DocumentIdentification = z.object({
  documents: z.array(
    z.object({
      docType: DocType,
      pageStart: z.number().int(),
      pageEnd: z.number().int(),
      isDraft: z.boolean(),
      title: z.string().nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  notes: z.string().nullable(),
});
export type DocumentIdentification = z.infer<typeof DocumentIdentification>;

// ---------- document.extract.<doc_type> ----------

export const DocumentExtractInput = z.object({
  docType: DocType,
  /** 1-based inclusive page range of this document in the file. */
  pageRange: z.tuple([z.number().int().min(1), z.number().int().min(1)]),
  emailContext: z
    .object({ subject: z.string().nullable(), sender: z.string().nullable() })
    .nullable()
    .default(null),
  /** Known shipment references, as hints only (never copied unless the document shows them). */
  expectedRefs: z.array(z.string()).max(20).default([]),
});
export type DocumentExtractInput = z.infer<typeof DocumentExtractInput>;

// One instance per field kind, so the provider schema references them instead of repeating them.
const FStr = F(z.string());
const FNum = F(z.number());
const FInt = F(z.number().int());
const FBool = F(z.boolean());
const Party = z.object({ name: FStr, address: FStr, country: FStr });
const ContainerLine = z.object({
  number: FStr,
  seal: FStr,
  type: FStr,
  packages: FInt,
  grossWeightKg: FNum,
  volumeCbm: FNum,
});
const Money = FNum;
const notes = z.string().nullable();

export const BillOfLadingExtraction = z.object({
  blNumber: FStr,
  blKind: F(z.enum(['master', 'house', 'sea_waybill', 'unknown'])),
  isDraft: FBool,
  carrier: FStr,
  shipper: Party,
  consignee: Party,
  notifyParty: Party,
  vessel: FStr,
  voyage: FStr,
  portOfLoading: FStr,
  portOfDischarge: FStr,
  placeOfReceipt: FStr,
  placeOfDelivery: FStr,
  containers: z.array(ContainerLine),
  packagesTotal: FInt,
  packageType: FStr,
  grossWeightKgTotal: FNum,
  volumeCbmTotal: FNum,
  goodsDescription: FStr,
  hsCodes: z.array(FStr),
  freightTerms: F(z.enum(['prepaid', 'collect', 'unknown'])),
  issueDate: FStr,
  onBoardDate: FStr,
  numberOfOriginals: FInt,
  notes,
});

export const AirWaybillExtraction = z.object({
  awbNumber: FStr,
  hawbNumber: FStr,
  airline: FStr,
  shipper: Party,
  consignee: Party,
  airportOfDeparture: FStr,
  airportOfDestination: FStr,
  flights: z.array(z.object({ flight: FStr, date: FStr })),
  pieces: FInt,
  grossWeightKg: FNum,
  chargeableWeightKg: FNum,
  dimensions: z.array(
    z.object({
      l: FNum,
      w: FNum,
      h: FNum,
      unit: F(z.enum(['cm', 'in'])),
      qty: FInt,
    }),
  ),
  natureOfGoods: FStr,
  chargesTerms: F(z.enum(['prepaid', 'collect', 'unknown'])),
  issueDate: FStr,
  notes,
});

export const CommercialInvoiceExtraction = z.object({
  invoiceNumber: FStr,
  invoiceDate: FStr,
  seller: Party,
  buyer: Party,
  consignee: Party,
  /** Shipping details, when the invoice shows them. */
  notifyParty: Party,
  vessel: FStr,
  portOfLoading: FStr,
  portOfDischarge: FStr,
  currency: FStr,
  incoterm: FStr,
  lines: z.array(
    z.object({
      description: FStr,
      hsCode: FStr,
      quantity: FNum,
      unit: FStr,
      unitPrice: Money,
      amount: Money,
      countryOfOrigin: FStr,
    }),
  ),
  subtotal: Money,
  freight: Money,
  insurance: Money,
  total: Money,
  packagesTotal: FInt,
  grossWeightKg: FNum,
  netWeightKg: FNum,
  notes,
});

export const PackingListExtraction = z.object({
  reference: FStr,
  date: FStr,
  shipper: Party,
  consignee: Party,
  packages: z.array(
    z.object({
      marks: FStr,
      type: FStr,
      count: FInt,
      netWeightKg: FNum,
      grossWeightKg: FNum,
      dimensionsCm: z.object({ l: FNum, w: FNum, h: FNum }),
    }),
  ),
  totals: z.object({
    packages: FInt,
    netWeightKg: FNum,
    grossWeightKg: FNum,
    volumeCbm: FNum,
  }),
  containerNumbers: z.array(FStr),
  sealNumbers: z.array(FStr),
  portOfLoading: FStr,
  portOfDischarge: FStr,
  notes,
});

export const CertificateOfOriginExtraction = z.object({
  certificateNumber: FStr,
  issuingBody: FStr,
  exporter: Party,
  consignee: Party,
  countryOfOrigin: FStr,
  transportDetails: FStr,
  goods: z.array(
    z.object({
      description: FStr,
      hsCode: FStr,
      quantity: FStr,
      grossWeightKg: FNum,
    }),
  ),
  invoiceReference: FStr,
  issueDate: FStr,
  isLegalised: FBool,
  notes,
});

export const ArrivalNoticeExtraction = z.object({
  carrier: FStr,
  blNumber: FStr,
  vessel: FStr,
  voyage: FStr,
  eta: FStr,
  portOfDischarge: FStr,
  consignee: Party,
  containers: z.array(ContainerLine),
  freeTimeDays: FInt,
  charges: z.array(z.object({ description: FStr, amount: Money, currency: FStr })),
  notes,
});

export const DeliveryOrderExtraction = z.object({
  doNumber: FStr,
  blNumber: FStr,
  containers: z.array(FStr),
  validUntil: FStr,
  issuedTo: FStr,
  releasingParty: FStr,
  notes,
});

/** Critical fields per document type (06 §10): the document's confidence is their minimum. */
export const CRITICAL_FIELDS: Record<string, string[]> = {
  bill_of_lading: [
    'blNumber',
    'containers.*.number',
    'packagesTotal',
    'grossWeightKgTotal',
    'shipper.name',
    'consignee.name',
    'portOfLoading',
    'portOfDischarge',
  ],
  air_waybill: ['awbNumber', 'pieces', 'grossWeightKg', 'airportOfDeparture', 'airportOfDestination'],
  commercial_invoice: ['invoiceNumber', 'total', 'currency', 'lines.*.amount'],
  packing_list: ['totals.packages', 'totals.grossWeightKg'],
  certificate_of_origin: ['countryOfOrigin', 'invoiceReference'],
  arrival_notice: ['blNumber', 'eta', 'containers.*.number'],
  delivery_order: ['doNumber', 'blNumber'],
};

// ---------- mismatch.draft_correction ----------

export const CorrectionDraftInput = z.object({
  recipient: z.object({
    name: z.string(),
    contactName: z.string().nullable(),
    language: z.enum(['en', 'ar']),
  }),
  shipmentRef: z.string(),
  /** Container, B/L or AWB number the recipient knows the shipment by. */
  reference: z.string().nullable().default(null),
  document: z.object({ docType: DocType, isDraft: z.boolean() }),
  mismatches: z
    .array(
      z.object({
        field: z.string(),
        values: z.array(z.object({ docType: z.string(), value: z.string() })),
        message: z.string(),
        /** The value the other documents agree on, decided by code; null when they do not agree. */
        suggestedValue: z.string().nullable().default(null),
        /** The documents that show the suggested value. */
        agreeingDocuments: z.array(z.string()).default([]),
      }),
    )
    .min(1),
  signature: z.string(),
});
export type CorrectionDraftInput = z.infer<typeof CorrectionDraftInput>;

export const CorrectionDraft = z.object({
  /** Includes the shipment reference. */
  subject: z.string(),
  body: z.string(),
  notes: z.string().nullable(),
});

// ---------- document.locate_fields ----------

/** Where fields sit on a scanned page (FEATURES-WOW §3 X-ray): the PDF has no text layer to read it from. */
export const LocateFieldsInput = z.object({
  docType: DocType,
  /** The phrases to find, each as the extraction quoted it. */
  fields: z
    .array(z.object({ key: z.string(), quote: z.string(), page: z.number().int().min(1).nullable() }))
    .min(1)
    .max(40),
});
export type LocateFieldsInput = z.infer<typeof LocateFieldsInput>;

export const FieldLocationsAnswer = z.object({
  /** Pages whose text does not read upright (sideways or upside down): boxes there are not trusted. */
  rotatedPages: z.array(z.number().int().min(1)),
  fields: z.array(
    z.object({
      key: z.string(),
      page: z.number().int().min(1).nullable(),
      /** [ymin, xmin, ymax, xmax] on a 0–1000 grid of the page; null when the phrase is not visible. */
      box: z.array(z.number()).nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
});
