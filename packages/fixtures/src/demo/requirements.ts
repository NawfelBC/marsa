import type { AnchorOffset } from '@marsa/core/anchor';
import type { DocType, RequirementStatus } from '@marsa/core/enums';
import { generateRequirements } from '@marsa/core/requirements';
import { minutesOf } from './time';
import type { SeedDocument, SeedRequirement, SeedShipment } from './types';

// Requirements for seeded shipments come from the same templates as live ones (03 §8, D26). Offsets are
// turned into instants around a fixed epoch standing for "now", then back into offsets.

const toDate = (offset: AnchorOffset | undefined) => (offset ? new Date(minutesOf(offset) * 60_000) : null);
const toOffset = (date: Date | null): AnchorOffset | null =>
  date ? { minutes: date.getTime() / 60_000 } : null;

export type Facts = Pick<
  SeedShipment,
  | 'mode'
  | 'direction'
  | 'stage'
  | 'isInsured'
  | 'isRegulated'
  | 'weBookedMainFreight'
  | 'booked'
  | 'etd'
  | 'eta'
  | 'ata'
> & { origin: [string, string]; requiresCertificateOfOrigin: boolean };

export interface RequirementPlan {
  status: RequirementStatus;
  waivedReason?: string;
  lastChased?: AnchorOffset;
  chaseCount?: number;
  document?: SeedDocument;
}

/**
 * Template requirements with a status plan per document type (and per draft/final for B/L rows). Types
 * missing from the plan stay `missing`; `extra` adds requirements the template only creates later.
 */
export function requirements(
  facts: Facts,
  plan: Partial<Record<DocType | 'bill_of_lading:draft' | 'bill_of_lading:final', RequirementPlan>>,
  extra: SeedRequirement[] = [],
): SeedRequirement[] {
  const generated = generateRequirements({
    mode: facts.mode,
    direction: facts.direction,
    stage: facts.stage,
    isInsured: facts.isInsured,
    isRegulated: facts.isRegulated,
    weBookedMainFreight: facts.weBookedMainFreight,
    requiresCertificateOfOrigin: facts.requiresCertificateOfOrigin,
    originCode: facts.origin[0],
    bookedAt: toDate(facts.booked),
    etd: toDate(facts.etd),
    eta: toDate(facts.eta),
    ata: toDate(facts.ata),
  });
  const rows = generated.map((g) => {
    const variant =
      g.docType === 'bill_of_lading' && g.isDraft !== null
        ? `bill_of_lading:${g.isDraft ? 'draft' : 'final'}`
        : null;
    const p = (variant ? plan[variant as keyof typeof plan] : undefined) ??
      plan[g.docType] ?? { status: 'missing' };
    return {
      docType: g.docType,
      alsoAccepts: g.alsoAccepts,
      isDraft: g.isDraft,
      label: g.label,
      requiredForStage: g.requiredForStage,
      due: toOffset(g.dueAt),
      ...p,
    } satisfies SeedRequirement;
  });
  return [...rows, ...extra];
}

/** A received document for a requirement (extraction a couple of minutes after receipt). */
export function doc(
  docType: DocType,
  received: AnchorOffset,
  options: {
    verified?: boolean;
    fields?: Record<string, unknown>;
    extraction?: Record<string, unknown>;
    message?: string;
    isDraft?: boolean;
    file?: { file: string; locations: SeedDocument['locations'] };
  } = {},
): SeedDocument {
  const extractedAt = { minutes: minutesOf(received) + 2 };
  return {
    docType,
    status: options.verified === false ? 'extracted' : 'verified',
    received,
    extracted: extractedAt,
    fields: options.fields,
    extraction: options.extraction,
    isDraft: options.isDraft,
    message: options.message,
    filename: `${docType.replace(/_/g, '-')}.pdf`,
    ...(options.file ? { file: options.file.file, locations: options.file.locations } : {}),
  };
}
