import { createHash } from 'node:crypto';
import type { AiRuntime } from '@marsa/ai';
import { DEMO_WITHDRAWN_NOTE } from '@marsa/core/cost-control';
import type { CrewRoleKey } from '@marsa/core/crew';
import type { Rules } from '@marsa/core/rules';
import {
  approvalsRepo,
  filesRepo,
  organizationsRepo,
  shipmentsRepo,
  tenantsRepo,
  tendersRepo,
  type TenantDb,
} from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { reviewShipment } from '../cost-controller/review';
import { parseTender, priceTender, type PriceOutcome } from '../tender-analyst/pipeline';

// "Show Full package" / "Back to Growth" (09 §3.6): the demo tenant hires the four Full crew members in
// normal mode (demo tenants are exempt from the golden-test gate, D9) and their work appears: Al Fajr's
// tender read and priced from the demo's rates, the KCS-10305 waiting time found by the Cost
// Controller, the procedures and customer rules (seeded). Back to Growth lets them go and withdraws
// what they left waiting, so the Growth screens match the mockups again.

export const FULL_CREW: CrewRoleKey[] = [
  'cost_controller',
  'credit_controller',
  'tender_analyst',
  'knowledge_officer',
];
export const DEMO_TENDER_NAME = 'Annual sea freight tender 2027';
const COST_SHIPMENT = 'KCS-10305';

export interface DemoDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  rules: Rules;
  now: Date;
  timeZone: string;
  log?: Logger;
}

export type FullOutcome =
  | { kind: 'not_demo' }
  | {
      kind: 'switched';
      tender: PriceOutcome | { kind: 'already' } | { kind: 'no_customer' };
      unbilled: number;
    };

export async function showFullPackage(
  deps: DemoDeps,
  input: { tenderFile: { filename: string; bytes: Uint8Array } | null },
): Promise<FullOutcome> {
  const { scope, now } = deps;
  const switched = await tenantsRepo.switchDemoPackage(scope, {
    package: 'full',
    crew: FULL_CREW.map((roleKey) => ({ roleKey, enabled: true, mode: 'normal' as const })),
    now,
  });
  if (!switched) return { kind: 'not_demo' };

  // The tender, once: read and priced as a person confirming the suggested columns would.
  let tender: PriceOutcome | { kind: 'already' } | { kind: 'no_customer' } = { kind: 'already' };
  const existing = (await tendersRepo.listTenders(scope)).find((t) => t.tender.name === DEMO_TENDER_NAME);
  if (!existing && input.tenderFile) {
    const customer = (await organizationsRepo.listOrganizations(scope, { kind: 'customer' })).find((o) =>
      o.nameNormalized.startsWith('al fajr'),
    );
    if (!customer) tender = { kind: 'no_customer' };
    else {
      const bytes = input.tenderFile.bytes;
      const storageKey = `uploads/${scope.tenantId}/demo/${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.xlsx`;
      await deps.storage.put(
        storageKey,
        bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      const fileId = await filesRepo.createUpload(scope, {
        storageKey,
        filename: input.tenderFile.filename,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
      tender = await priceTenderFile(deps, {
        name: DEMO_TENDER_NAME,
        customerId: customer.id,
        fileId,
        deadlineAt: new Date(now.getTime() + 19 * 86_400_000),
      });
    }
  }

  // The Cost Controller's catch on the shipment behind INV-20931.
  const shipment = await shipmentsRepo.getShipmentByRef(scope, COST_SHIPMENT);
  const review = shipment ? await reviewShipment({ ...deps }, shipment.id) : null;
  return { kind: 'switched', tender, unbilled: review?.kind === 'reviewed' ? review.unbilled : 0 };
}

/**
 * A tender file read and priced as a person confirming the suggested columns would: the Full switch's
 * tender, and the "Start tender" step of demo scenario 8 on the emailed workbook.
 */
export async function priceTenderFile(
  deps: DemoDeps,
  input: { name: string; customerId: string | null; fileId: string; deadlineAt: Date | null },
): Promise<PriceOutcome> {
  const { scope, now } = deps;
  const id = await tendersRepo.createTender(scope, input);
  await parseTender(deps, id);
  const parsed = await tendersRepo.getTender(scope, id);
  const state = parsed?.tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
  if (parsed && state)
    await tendersRepo.confirmMapping(scope, id, {
      state,
      strategy: { markupPercent: null, volumeDiscount: null },
      currency: parsed.tender.currency ?? 'USD',
      deadlineAt: parsed.tender.deadlineAt,
      now,
    });
  return priceTender(deps, id);
}

export async function backToGrowth(
  deps: Pick<DemoDeps, 'scope' | 'now'>,
): Promise<{ withdrawn: number } | null> {
  const { scope, now } = deps;
  const switched = await tenantsRepo.switchDemoPackage(scope, {
    package: 'growth',
    crew: FULL_CREW.map((roleKey) => ({ roleKey, enabled: false, mode: 'off' as const })),
    now,
  });
  if (!switched) return null;
  let withdrawn = 0;
  for (const a of await approvalsRepo.pendingQueue(scope))
    if (
      FULL_CREW.includes(a.crewRoleKey) &&
      (await approvalsRepo.cancelApproval(scope, a.id, DEMO_WITHDRAWN_NOTE, now))
    )
      withdrawn++;
  return { withdrawn };
}
