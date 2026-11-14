import { createHash } from 'node:crypto';
import { callAi, type AiRuntime, type PromptOutput } from '@marsa/ai';
import {
  headerSignature,
  parseRateRows,
  templateFits,
  type ColumnMapping,
  type RateField,
} from '@marsa/core/freight';
import type { Mode } from '@marsa/core/enums';
import {
  dedupeMaterial,
  isReplyEmail,
  normaliseObservation,
  reachesCrew,
  sourceKindFor,
  type ExtractedObservation,
  type NormalisedObservation,
} from '@marsa/core/rate-memory';
import { stripForwardPrefixes } from '@marsa/core/forwarding';
import { aiThresholds } from '@marsa/core/thresholds';
import { addDays, localDateString } from '@marsa/core/time';
import {
  filesRepo,
  inboxRepo,
  pricingRepo,
  rateMemoryRepo,
  supplierContactsRepo,
  tenantsRepo,
  type TenantDb,
} from '@marsa/db';
import { headerRowIndex, readTables, type FileStorage } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { attachmentText } from '../shared/attachments';
import { coordinatorSettings } from '../operations-coordinator/settings';
import { counterpartOf } from './history';

// rates.observe (M14 §2): the prices in one past email become rate observations. The AI lists what it
// reads with evidence (`rates.extract_observations`); code resolves places, keeps the original currency,
// deduplicates and stores. A rate sheet whose columns match a saved mapping is read by the rate-sheet
// import's own parser instead (B206). Nothing is priced, sent or proposed here: an observation is used only
// after a person confirms it (02 §3.6b).

export interface ObserveDeps {
  scope: TenantDb;
  ai: AiRuntime;
  storage: FileStorage;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export type ObserveOutcome =
  | { kind: 'skipped'; reason: 'not_found' | 'live_message' | 'ai_unusable' }
  | { kind: 'observed'; found: number; stored: number; quoteSent: boolean };

type Extracted = PromptOutput<'rates.extract_observations'>;

const SHEET = /\.(xlsx|csv)$/i;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const field = <T>(f: { value: T | null; confidence: number; source: { quote: string | null } }) => ({
  value: f.value,
  confidence: f.confidence,
  quote: f.source.quote,
});
const plain = <T>(value: T | null, confidence: number) => ({
  value,
  confidence: value === null ? 0 : confidence,
  quote: null,
});

/** The model's observation in core's shape: evidence on the fields that carry it, the rest plain. */
export function toExtracted(o: Extracted['observations'][number]): ExtractedObservation {
  return {
    kind: o.kind,
    mode: plain(o.mode, o.confidence),
    origin: field(o.origin),
    originLocode: o.originLocode,
    destination: field(o.destination),
    destinationLocode: o.destinationLocode,
    via: plain(o.via, o.confidence),
    unit: plain(o.unit, o.confidence),
    equipment: plain(o.equipment, o.confidence),
    price: field(o.price),
    currency: field(o.currency),
    minCharge: plain(o.minCharge, o.confidence),
    transitDays: plain(o.transitDays, o.confidence),
    validFrom: plain(o.validFrom, o.confidence),
    validTo: field(o.validTo),
    party: plain(o.party, o.confidence),
    surcharges: o.surcharges,
    confidence: o.confidence,
  };
}

/** The mode a saved mapping prices: container columns are FCL, W/M LCL, weight breaks air, a truck road. */
function modeOfMapping(mapping: ColumnMapping): Mode | null {
  const fields = Object.values(mapping).filter((f): f is RateField => Boolean(f));
  if (fields.some((f) => f === 'per_20' || f === 'per_40' || f === 'per_40hc')) return 'sea_fcl';
  if (fields.includes('per_wm')) return 'sea_lcl';
  if (fields.some((f) => f.startsWith('break:'))) return 'air';
  if (fields.includes('per_shipment')) return 'road';
  return null;
}

/**
 * A spreadsheet attachment whose header matches a saved mapping, read by the rate-sheet import's parser:
 * each parsed row is an observation code read itself (confidence 1). Only a mapping with a currency column
 * is used: without one the sheet's currency would be a guess, and the AI reads the sheet instead.
 */
export async function sheetObservations(
  deps: ObserveDeps,
  file: { id: string; filename: string; storageKey: string },
  observedOn: string,
  maxAgeDays: number,
): Promise<Array<NormalisedObservation & { service: string }> | null> {
  const stored = await deps.storage.get(file.storageKey);
  if (!stored) return null;
  const tables = await readTables(stored.bytes, file.filename);
  if (!tables.ok) return null;
  for (const table of tables.value) {
    const h = headerRowIndex(table.rows);
    const template = await pricingRepo.templateBySignature(deps.scope, headerSignature(table.rows[h] ?? []));
    if (!template || !templateFits(table.rows[h] ?? [], template.mapping as ColumnMapping)) continue;
    const mapping = template.mapping as ColumnMapping;
    const mode = modeOfMapping(mapping);
    if (!mode || !Object.values(mapping).includes('currency')) return null;
    const hasValidTo = Object.values(mapping).includes('validTo');
    const result = parseRateRows(table.rows.slice(h + 1), mapping as Record<number, RateField | null>, {
      mode,
      currency: 'USD',
      validFrom: observedOn,
      validTo: addDays(observedOn, maxAgeDays),
      headerRow: h,
      rowNumbers: table.rowNumbers.slice(h + 1),
      decimalComma: table.delimiter === ';',
      headers: table.rows[h] ?? [],
    });
    return result.rates.flatMap((r) => {
      const band = [...r.breaks].sort((a, b) => a.minQty - b.minQty)[0];
      if (!band) return [];
      return [
        {
          kind: 'bought' as const,
          mode,
          originCode: r.originCode,
          originText: r.originCode,
          destinationCode: r.destinationCode,
          destinationText: r.destinationCode,
          viaCode: r.viaCode,
          unit: r.unit,
          equipment:
            r.unit === 'per_20'
              ? '20GP'
              : r.unit === 'per_40'
                ? '40GP'
                : r.unit === 'per_40hc'
                  ? '40HC'
                  : null,
          priceMinor: band.priceMinor,
          currency: r.currency,
          minChargeMinor: r.minChargeMinor,
          transitDays: r.transitDays,
          validFrom: r.validFrom === observedOn ? null : r.validFrom,
          validTo: hasValidTo ? r.validTo : null,
          partyName: r.carrierName,
          // The sheet's own service column (a truck type), kept for an emailed sheet's import (B282).
          service: r.service,
          surcharges: r.surcharges,
          confidence: 1,
          evidence: { mapping: { quote: `Saved mapping "${template.name}"`, confidence: 1 } },
        },
      ];
    });
  }
  return null;
}

export async function observeRates(deps: ObserveDeps, messageId: string): Promise<ObserveOutcome> {
  const { scope } = deps;
  const m = await inboxRepo.getForProcessing(scope, messageId);
  if (!m) return { kind: 'skipped', reason: 'not_found' };
  // Live mail is the crew's: its rate replies go to the Procurement Officer, not into memory here.
  if (reachesCrew(m.source)) return { kind: 'skipped', reason: 'live_message' };
  const [rules, tenant, settings] = await Promise.all([
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    tenantsRepo.crewSettings(scope, 'operations_coordinator').then(coordinatorSettings),
  ]);
  const maxAgeDays = rules.pricing.rateMemory.maxAgeDays;
  const outbound = m.direction === 'outbound';
  // An uploaded email's date is not authenticated: never later than when Marsa stored it, so a date in the
  // future cannot make it the "newest" price.
  const observedAt = new Date(Math.min((m.receivedAt ?? m.createdAt).getTime(), m.createdAt.getTime()));
  const observedOn = localDateString(observedAt, deps.timeZone);
  const party = await counterpartOf(
    scope,
    outbound ? (m.to[0] ?? null) : m.fromAddress,
    settings.freeMailDomains,
  );
  const files = await filesRepo.filesOfMessage(scope, m.id);

  // Sheets a saved mapping reads: code's own reading, kept out of what the AI is shown.
  const fromSheets: Array<{ o: NormalisedObservation; fileId: string }> = [];
  const readByCode = new Set<string>();
  if (!outbound) {
    for (const f of files.filter((x) => SHEET.test(x.filename))) {
      const rows = await sheetObservations(deps, f, observedOn, maxAgeDays);
      if (rows?.length) {
        readByCode.add(f.id);
        fromSheets.push(...rows.map((o) => ({ o, fileId: f.id })));
      }
    }
  }
  const aiFiles = files.filter((f) => !readByCode.has(f.id));
  const attachments = aiFiles.length
    ? await attachmentText(scope, deps.storage, m.id, { only: aiFiles.map((f) => f.id) })
    : null;

  const extracted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'pricing_officer',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'rates.extract_observations',
    input: {
      direction: outbound ? 'outbound' : 'inbound',
      counterpart: { role: party.kind, name: party.name },
      from: { address: m.fromAddress, name: m.fromName },
      subject: m.subject,
      bodyText: (m.bodyText ?? '').slice(0, 12_000),
      attachmentsText: attachments,
      messageDate: observedOn,
    },
    subject: { type: 'message', id: m.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
    memoryScope: { organizationId: party.organizationId },
    // Reading the past does not count as using the team's memory.
    readOnly: true,
  });
  if (!extracted.ok) {
    if (extracted.error.retryable) throw new Error(`rates.extract_observations: ${extracted.error.message}`);
    if (fromSheets.length === 0) return { kind: 'skipped', reason: 'ai_unusable' };
  }

  const thresholds = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds);
  const reply = isReplyEmail(m.subject, m.headers['in-reply-to']);
  const oneFile = aiFiles.length === 1 ? aiFiles[0]! : null;
  const sheetFile = aiFiles.find((f) => SHEET.test(f.filename)) ?? null;
  // The same original forwarded by two colleagues is one price: it is named by its sender, subject and date.
  const sourceRef = m.forwardedByAddress
    ? `fwd:${m.fromAddress ?? ''}|${(stripForwardPrefixes(m.subject) ?? '').toLowerCase()}|${observedAt.toISOString()}`
    : (m.internetMessageId ?? m.id);
  const rows: rateMemoryRepo.NewObservation[] = [];
  const add = (
    o: NormalisedObservation,
    kind: rateMemoryRepo.NewObservation['sourceKind'],
    fileId: string | null,
    aiCallId: string | null,
  ) => {
    // A sold price belongs to the customer it went to; a bought one to the partner or carrier who sent it.
    const own =
      o.kind === 'sold' ? party.kind === 'customer' : party.kind === 'partner' || party.kind === 'carrier';
    rows.push({
      ...o,
      organizationId: own ? party.organizationId : null,
      carrierId: own && party.kind === 'carrier' ? party.organizationId : null,
      observedAt,
      sourceMessageId: m.id,
      sourceFileId: fileId,
      sourceKind: kind,
      evidence: {
        fields: o.evidence,
        aiCallId,
        partyName: o.partyName ?? party.name,
      },
      dedupeKey: sha(dedupeMaterial({ ...o, tenantId: scope.tenantId, observedOn, sourceRef })),
    });
  };
  // Rate memory has no service column: the import's service stays out of the observation.
  for (const { o, fileId } of fromSheets) {
    const { service: _service, ...observation } = o as NormalisedObservation & { service?: string };
    add(observation, 'rate_sheet_attachment', fileId, null);
  }
  const found = extracted.ok ? extracted.data.observations : [];
  for (const raw of found) {
    // A sold price only from mail the forwarder sent, a bought one only from mail sent to them.
    if ((raw.kind === 'sold') !== outbound) continue;
    const n = normaliseObservation(toExtracted(raw));
    if (!n.ok) continue;
    const kind = sourceKindFor({
      kind: n.observation.kind,
      foundIn: raw.foundIn,
      attachmentIsSheet: raw.foundIn === 'attachment' && sheetFile !== null,
      isReply: reply,
    });
    const fileId =
      raw.foundIn === 'attachment'
        ? sheetFile && kind === 'rate_sheet_attachment'
          ? sheetFile.id
          : (oneFile?.id ?? null)
        : null;
    // Below "accepted" (06 §8.3) it is kept, shown with its low confidence, and never used for pricing.
    add(
      { ...n.observation, confidence: Math.min(n.observation.confidence, 1) },
      kind,
      fileId,
      extracted.ok ? extracted.aiCallId : null,
    );
  }
  const stored = await rateMemoryRepo.insertObservations(scope, rows);
  // Who sent a supplier's price (B271): suggested as a contact of that supplier, with what they quoted,
  // for a person to confirm. Never in the way of the prices themselves.
  if (!outbound && m.fromAddress && rows.some((r) => r.kind === 'bought'))
    await supplierContactsRepo
      .suggestFromRateMemory(scope, { email: m.fromAddress })
      .catch((e: unknown) =>
        deps.log?.warn({ event: 'rates.contact_suggestion_failed', messageId: m.id, err: e }),
      );
  const quoteSent = outbound && rows.some((r) => r.kind === 'sold' && r.confidence >= thresholds.review);
  if (quoteSent) await rateMemoryRepo.markQuoteSent(scope, m.id);
  if (m.importId) await rateMemoryRepo.refreshImportRates(scope, m.importId);
  deps.log?.info({ event: 'rates.observed', messageId: m.id, found: rows.length, stored });
  return { kind: 'observed', found: rows.length, stored, quoteSent };
}
