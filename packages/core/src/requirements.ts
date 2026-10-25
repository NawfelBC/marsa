import { AE_REQUIREMENT_TEMPLATES } from './country/ae';
import type { RequirementTemplate, TemplateMode } from './country/types';
import type { DocType, Mode, ShipmentDirection, ShipmentStage } from './enums';
import { SHIPMENT_STAGES } from './enums';

// Generates a shipment's document requirements from the country pack templates (03 §8, D26). The optional
// rows (○) are switched on by facts about the shipment and its customer, never by AI.

export interface RequirementFacts {
  mode: Mode;
  direction: ShipmentDirection;
  stage: ShipmentStage;
  isInsured: boolean;
  isRegulated: boolean;
  weBookedMainFreight: boolean;
  /** The customer's rule `requiresCertificateOfOrigin` (organizations.flags). */
  requiresCertificateOfOrigin: boolean;
  originCode: string | null;
  bookedAt: Date | null;
  etd: Date | null;
  eta: Date | null;
  ata: Date | null;
}

export interface GeneratedRequirement {
  docType: DocType;
  alsoAccepts: DocType[];
  isDraft: boolean | null;
  label: string;
  requiredForStage: ShipmentStage;
  dueAt: Date | null;
}

const GCC = new Set(['AE', 'SA', 'OM', 'QA', 'BH', 'KW']);
const HOUR = 3_600_000;

function templateMode(mode: Mode): TemplateMode {
  return mode === 'air' ? 'air' : mode === 'road' ? 'road' : 'sea';
}

function applies(t: RequirementTemplate, f: RequirementFacts): boolean {
  switch (t.condition) {
    case 'always':
      return true;
    case 'insured':
      return f.isInsured;
    case 'requires_certificate_of_origin':
      return f.requiresCertificateOfOrigin;
    case 'regulated':
      return f.isRegulated;
    case 'we_booked_main_freight':
      return f.weBookedMainFreight;
    case 'gcc_origin':
      return f.originCode !== null && GCC.has(f.originCode.slice(0, 2).toUpperCase());
  }
}

function reached(stage: ShipmentStage, target: ShipmentStage): boolean {
  return SHIPMENT_STAGES.indexOf(stage) >= SHIPMENT_STAGES.indexOf(target);
}

export function generateRequirements(
  facts: RequirementFacts,
  templates: RequirementTemplate[] = AE_REQUIREMENT_TEMPLATES,
): GeneratedRequirement[] {
  // A cross-trade shipment follows the export list (we organise departure documents).
  const direction = facts.direction === 'import' ? 'import' : 'export';
  const anchors = { booking: facts.bookedAt, etd: facts.etd, eta: facts.eta, ata: facts.ata };
  return templates
    .filter((t) => t.mode === templateMode(facts.mode) && t.direction === direction)
    .filter((t) => applies(t, facts))
    .filter((t) => t.addedAtStage === null || reached(facts.stage, t.addedAtStage))
    .map((t) => {
      const base = anchors[t.due.anchor];
      return {
        docType: t.docType,
        alsoAccepts: t.alsoAccepts,
        isDraft: t.isDraft,
        label: t.label,
        requiredForStage: t.requiredForStage,
        dueAt: base ? new Date(base.getTime() + t.due.offsetHours * HOUR) : null,
      };
    });
}
