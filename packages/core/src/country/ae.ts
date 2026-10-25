import type {
  ChargeCodeDef,
  CountryPack,
  RequirementTemplate,
  TemplateDirection,
  TemplateMode,
} from './types';

// United Arab Emirates country pack: defaults only; every value is overridable per tenant.

type Row = Omit<RequirementTemplate, 'mode' | 'direction' | 'alsoAccepts' | 'isDraft' | 'addedAtStage'> &
  Partial<Pick<RequirementTemplate, 'alsoAccepts' | 'isDraft' | 'addedAtStage'>>;

const rows = (mode: TemplateMode, direction: TemplateDirection, list: Row[]): RequirementTemplate[] =>
  list.map((r) => ({ alsoAccepts: [], isDraft: null, addedAtStage: null, ...r, mode, direction }));

const h = (anchor: RequirementTemplate['due']['anchor'], offsetHours: number) => ({ anchor, offsetHours });

/** Requirement templates, exactly as 03-freight-domain §8 (the single source, D26). */
export const AE_REQUIREMENT_TEMPLATES: RequirementTemplate[] = [
  ...rows('sea', 'export', [
    {
      docType: 'booking_confirmation',
      requiredForStage: 'booked',
      due: h('booking', 24),
      condition: 'always',
      label: 'Booking confirmation',
    },
    {
      docType: 'commercial_invoice',
      requiredForStage: 'documents_pending',
      due: h('etd', -48),
      condition: 'always',
      label: 'Commercial invoice',
    },
    {
      docType: 'packing_list',
      requiredForStage: 'documents_pending',
      due: h('etd', -48),
      condition: 'always',
      label: 'Packing list',
    },
    {
      docType: 'shipping_instructions',
      requiredForStage: 'documents_pending',
      due: h('etd', -48),
      condition: 'always',
      label: "Shipper's B/L instructions",
    },
    {
      docType: 'certificate_of_origin',
      requiredForStage: 'documents_pending',
      due: h('etd', -48),
      condition: 'requires_certificate_of_origin',
      label: 'Certificate of origin',
    },
    {
      docType: 'export_declaration',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'always',
      label: 'Export declaration (by broker)',
    },
    {
      docType: 'permit',
      requiredForStage: 'documents_pending',
      due: h('etd', -48),
      condition: 'regulated',
      label: 'Permit (regulated goods)',
    },
    {
      docType: 'insurance_certificate',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'insured',
      label: 'Insurance certificate',
    },
    {
      docType: 'bill_of_lading',
      isDraft: true,
      requiredForStage: 'in_transit',
      due: h('etd', -24),
      condition: 'always',
      label: 'Draft B/L (approved)',
    },
    {
      docType: 'bill_of_lading',
      alsoAccepts: ['sea_waybill'],
      isDraft: false,
      requiredForStage: 'in_transit',
      due: h('etd', 48),
      condition: 'always',
      label: 'Final B/L or sea waybill',
    },
  ]),
  ...rows('sea', 'import', [
    {
      docType: 'booking_confirmation',
      requiredForStage: 'booked',
      due: h('booking', 24),
      condition: 'we_booked_main_freight',
      label: 'Booking confirmation',
    },
    {
      docType: 'bill_of_lading',
      alsoAccepts: ['sea_waybill'],
      requiredForStage: 'arrived',
      due: h('eta', -72),
      condition: 'always',
      label: 'B/L copy (or telex release / sea waybill)',
    },
    {
      docType: 'commercial_invoice',
      requiredForStage: 'customs',
      due: h('eta', -72),
      condition: 'always',
      label: 'Commercial invoice',
    },
    {
      docType: 'packing_list',
      requiredForStage: 'customs',
      due: h('eta', -72),
      condition: 'always',
      label: 'Packing list',
    },
    {
      docType: 'certificate_of_origin',
      requiredForStage: 'customs',
      due: h('eta', -72),
      condition: 'requires_certificate_of_origin',
      label: 'Certificate of origin',
    },
    {
      docType: 'arrival_notice',
      requiredForStage: 'arrived',
      due: h('eta', 0),
      condition: 'always',
      label: 'Arrival notice',
    },
    {
      docType: 'insurance_certificate',
      requiredForStage: 'customs',
      due: h('eta', -72),
      condition: 'insured',
      label: 'Insurance certificate',
    },
    {
      docType: 'delivery_order',
      requiredForStage: 'customs',
      due: h('ata', 24),
      condition: 'always',
      addedAtStage: 'arrived',
      label: 'Delivery order',
    },
    {
      docType: 'permit',
      requiredForStage: 'customs',
      due: h('eta', -72),
      condition: 'regulated',
      label: 'Permit (regulated goods)',
    },
  ]),
  // Air: the sea rows with the air waybill in place of the B/L rows and 24 h lead times (03 §8).
  ...rows('air', 'export', [
    {
      docType: 'booking_confirmation',
      requiredForStage: 'booked',
      due: h('booking', 24),
      condition: 'always',
      label: 'Booking confirmation',
    },
    {
      docType: 'commercial_invoice',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'always',
      label: 'Commercial invoice',
    },
    {
      docType: 'packing_list',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'always',
      label: 'Packing list',
    },
    {
      docType: 'shipping_instructions',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'always',
      label: "Shipper's letter of instruction",
    },
    {
      docType: 'certificate_of_origin',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'requires_certificate_of_origin',
      label: 'Certificate of origin',
    },
    {
      docType: 'export_declaration',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'always',
      label: 'Export declaration (by broker)',
    },
    {
      docType: 'permit',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'regulated',
      label: 'Permit (regulated goods)',
    },
    {
      docType: 'insurance_certificate',
      requiredForStage: 'documents_pending',
      due: h('etd', -24),
      condition: 'insured',
      label: 'Insurance certificate',
    },
    {
      docType: 'air_waybill',
      requiredForStage: 'in_transit',
      due: h('etd', 0),
      condition: 'always',
      label: 'Air waybill (MAWB / HAWB)',
    },
  ]),
  ...rows('air', 'import', [
    {
      docType: 'booking_confirmation',
      requiredForStage: 'booked',
      due: h('booking', 24),
      condition: 'we_booked_main_freight',
      label: 'Booking confirmation',
    },
    {
      docType: 'air_waybill',
      requiredForStage: 'arrived',
      due: h('eta', -24),
      condition: 'always',
      label: 'Air waybill (MAWB / HAWB)',
    },
    {
      docType: 'commercial_invoice',
      requiredForStage: 'customs',
      due: h('eta', -24),
      condition: 'always',
      label: 'Commercial invoice',
    },
    {
      docType: 'packing_list',
      requiredForStage: 'customs',
      due: h('eta', -24),
      condition: 'always',
      label: 'Packing list',
    },
    {
      docType: 'certificate_of_origin',
      requiredForStage: 'customs',
      due: h('eta', -24),
      condition: 'requires_certificate_of_origin',
      label: 'Certificate of origin',
    },
    {
      docType: 'arrival_notice',
      requiredForStage: 'arrived',
      due: h('eta', 0),
      condition: 'always',
      label: 'Arrival notice',
    },
    {
      docType: 'insurance_certificate',
      requiredForStage: 'customs',
      due: h('eta', -24),
      condition: 'insured',
      label: 'Insurance certificate',
    },
    {
      docType: 'delivery_order',
      requiredForStage: 'customs',
      due: h('ata', 24),
      condition: 'always',
      addedAtStage: 'arrived',
      label: 'Airline release',
    },
    {
      docType: 'permit',
      requiredForStage: 'customs',
      due: h('eta', -24),
      condition: 'regulated',
      label: 'Permit (regulated goods)',
    },
  ]),
  // Road (GCC): the same rows for both directions.
  ...(['export', 'import'] as const).flatMap((direction) =>
    rows('road', direction, [
      {
        docType: 'commercial_invoice',
        requiredForStage: 'documents_pending',
        due: h('etd', -24),
        condition: 'always',
        label: 'Commercial invoice',
      },
      {
        docType: 'packing_list',
        requiredForStage: 'documents_pending',
        due: h('etd', -24),
        condition: 'always',
        label: 'Packing list',
      },
      {
        docType: 'certificate_of_origin',
        requiredForStage: 'documents_pending',
        due: h('etd', -24),
        condition: 'gcc_origin',
        label: 'Certificate of origin',
      },
      {
        docType: 'road_consignment_note',
        requiredForStage: 'in_transit',
        due: h('etd', 0),
        condition: 'always',
        label: 'Truck consignment note / CMR',
      },
      {
        docType: 'export_declaration',
        requiredForStage: 'customs',
        due: h('eta', -24),
        condition: 'always',
        label: 'Exit / entry declarations',
      },
    ]),
  ),
];

// 03 §9 local charges plus the costs suppliers bill a forwarder. Categories are the defaults of 03 §10
// [Default/Uncertain]: international transport and connected services zero-rated, local services
// standard-rated, government fees paid on the customer's behalf out of scope.
export const AE_CHARGE_CODES: ChargeCodeDef[] = [
  {
    code: 'FREIGHT',
    name: 'Freight (sea, air, international road)',
    vatCategory: 'zero',
    aliases: ['ocean freight', 'air freight', 'freight charges'],
    rebillable: true,
  },
  {
    code: 'THC',
    name: 'Terminal handling charge',
    vatCategory: 'zero',
    aliases: ['terminal handling', 'thc 20ft', 'thc 40ft'],
    rebillable: true,
  },
  {
    code: 'DO',
    name: 'Delivery order fee',
    vatCategory: 'zero',
    aliases: ['delivery order', 'do fee', 'do extension'],
    rebillable: true,
  },
  {
    code: 'DOC',
    name: 'Documentation fee',
    vatCategory: 'zero',
    aliases: ['documentation', 'doc fee', 'telex release', 'bl fee'],
    rebillable: true,
  },
  {
    code: 'ORIGIN_HANDLING',
    name: 'Origin handling and export services (abroad)',
    vatCategory: 'out_of_scope',
    aliases: ['origin handling', 'export customs', 'pick-up from factory'],
    rebillable: true,
  },
  {
    code: 'AIR_HANDLING',
    name: 'Airport handling',
    vatCategory: 'zero',
    aliases: ['airport handling', 'cargo handling'],
    rebillable: true,
  },
  {
    code: 'CUSTOMS_CLEARANCE',
    name: 'Customs clearance service',
    vatCategory: 'standard',
    aliases: ['customs clearance', 'clearance service', 'brokerage'],
    rebillable: true,
  },
  {
    code: 'CUSTOMS_DECL_FEE',
    name: 'Customs declaration fee (government)',
    vatCategory: 'out_of_scope',
    aliases: ['declaration fee', 'customs duty', 'government fee'],
    rebillable: true,
  },
  {
    code: 'INSPECTION',
    name: 'Customs or port inspection handling',
    vatCategory: 'standard',
    aliases: ['inspection'],
    rebillable: true,
  },
  {
    code: 'TRANSPORT_LOCAL',
    name: 'Local transport and haulage',
    vatCategory: 'standard',
    aliases: ['haulage', 'local delivery', 'trucking', 'transport'],
    rebillable: true,
  },
  {
    code: 'WAITING',
    name: 'Waiting time and detention of trucks',
    vatCategory: 'standard',
    aliases: ['waiting time', 'truck detention'],
    rebillable: true,
  },
  {
    code: 'PORT_FEES',
    name: 'Port gate and access fees',
    vatCategory: 'standard',
    aliases: ['gate pass', 'port pass', 'token fee'],
    rebillable: true,
  },
  {
    code: 'STORAGE',
    name: 'Storage after free time',
    vatCategory: 'standard',
    aliases: ['storage', 'demurrage', 'detention'],
    rebillable: true,
  },
  {
    code: 'WAREHOUSE',
    name: 'Warehousing and handling',
    vatCategory: 'standard',
    aliases: ['warehouse handling', 'forklift', 'labour', 'palletising'],
    rebillable: true,
  },
];

export const AE: CountryPack = {
  code: 'AE',
  currency: 'AED',
  timezone: 'Asia/Dubai',
  vat: { standardRate: 0.05, categoryRates: { standard: 0.05, zero: 0, exempt: 0, out_of_scope: 0 } },
  trn: { length: 15, commonPrefix: '100' },
  workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  requirementTemplates: AE_REQUIREMENT_TEMPLATES,
  chargeCodes: AE_CHARGE_CODES,
  correctionHints: {
    draftBillOfLading:
      'Corrections are usually free while the B/L is still a draft, but carriers charge an amendment fee once it is final.',
    default: 'Ask for the correction before the document is used for customs or release.',
  },
};
