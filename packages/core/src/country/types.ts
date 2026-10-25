import type { DocType, ShipmentStage, VatCategory, Weekday } from '../enums';

/** Which shipment date a requirement's due time is computed from. */
export type DueAnchor = 'booking' | 'etd' | 'eta' | 'ata';

/** Conditions for optional (○) requirement rows, evaluated by code from shipment and organization data. */
export const REQUIREMENT_CONDITIONS = [
  'always',
  'insured',
  'requires_certificate_of_origin',
  'regulated',
  'we_booked_main_freight',
  'gcc_origin',
] as const;
export type RequirementCondition = (typeof REQUIREMENT_CONDITIONS)[number];

export type TemplateMode = 'sea' | 'air' | 'road';
export type TemplateDirection = 'import' | 'export';

/** One row of a document requirement template (03-freight-domain §8, D26). */
export interface RequirementTemplate {
  mode: TemplateMode;
  direction: TemplateDirection;
  docType: DocType;
  /** Other document types that satisfy the same requirement (e.g. a sea waybill instead of a B/L). */
  alsoAccepts: DocType[];
  /** Only a draft (true) or only a final document (false) satisfies it; null = either. */
  isDraft: boolean | null;
  requiredForStage: ShipmentStage;
  due: { anchor: DueAnchor; offsetHours: number };
  condition: RequirementCondition;
  /** Created when the shipment reaches this stage instead of at creation (e.g. delivery order at `arrived`). */
  addedAtStage: ShipmentStage | null;
  label: string;
}

export interface ChargeCodeDef {
  code: string;
  name: string;
  vatCategory: VatCategory;
  /** Words suppliers use for it ("gate pass", "waiting time"). */
  aliases: string[];
  /** May be billed on to the customer when it is not in the quote (unbilled cost hint, 02 §2.8). */
  rebillable: boolean;
}

export interface CountryPack {
  code: string;
  currency: string;
  timezone: string;
  vat: { standardRate: number; categoryRates: Record<VatCategory, number> };
  trn: { length: number; commonPrefix: string };
  workingDays: Weekday[];
  requirementTemplates: RequirementTemplate[];
  /**
   * Charge codes with their default VAT category (03 §9–10): the AP Officer's VAT check and cost
   * comparison. A configurable table, confirmed with each client's accountant, not hard-coded truth.
   */
  chargeCodes: ChargeCodeDef[];
  /** What fixing a document costs, shown with a suggested fix (02 §2.7). */
  correctionHints: { draftBillOfLading: string; default: string };
}
