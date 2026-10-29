import { createHash } from 'node:crypto';
import { callAi, type AiRuntime } from '@marsa/ai';
import { floorFor } from '@marsa/core/freight';
import { currencyExponent } from '@marsa/core/format';
import { fullDate } from '@marsa/core/metrics';
import { countryIn, locodeCandidates } from '@marsa/core/locodes';
import { resolveLocation } from '@marsa/core/locations';
import { displayOrganizationName } from '@marsa/core/names';
import type { Rules } from '@marsa/core/rules';
import {
  GAP_TEXT,
  laneKey,
  laneMarkup,
  lanesFromRows,
  mappingFromSuggestion,
  priceTenderLane,
  ruleMarkupFor,
  tenderSummary,
  type TenderLaneDraft,
  type TenderMapping,
} from '@marsa/core/tender';
import { DEFAULT_AI_THRESHOLDS } from '@marsa/core/thresholds';
import { localDateString } from '@marsa/core/time';
import { filesRepo, pricingRepo, tenantsRepo, tendersRepo, writeAudit, type TenantDb } from '@marsa/db';
import {
  mappingInput,
  readTenderWorkbook,
  writeTenderOutput,
  type FileStorage,
  type Notifier,
  type TenderSheet,
} from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { recordTask } from '../shared/live';
import { AiUnavailable } from '../operations-coordinator/process-message';

// The Tender Analyst (02 §3.12): the workbook is read and each lane sheet's columns mapped by the AI
// (`tender.map_columns`) for a person to confirm; then every lane is read through the confirmed
// mapping, its places found by code (the AI only chooses among code's candidates for what code cannot
// name), priced by the freight engine from the tenant's rates with the tender's margin strategy, or
// left as a gap with its reason; the filled copy of the customer's own file is written last.

export interface TenderDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  rules: Rules;
  now: Date;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

const LOCATION_BATCH = 50;
const CURRENCIES = ['USD', 'AED', 'EUR', 'SAR', 'GBP', 'OMR', 'QAR', 'KWD', 'BHD', 'INR', 'CNY'];

const aiCtx = (deps: TenderDeps) => ({
  tenantId: deps.scope.tenantId,
  traceId: deps.scope.ctx.traceId,
  crewRoleKey: 'tender_analyst' as const,
  anchor: deps.anchor ?? null,
});

type Workbook =
  { ok: true; sheets: TenderSheet[]; bytes: Uint8Array; filename: string } | { ok: false; error: string };

async function workbookOf(deps: TenderDeps, fileId: string): Promise<Workbook> {
  const file = await filesRepo.getFile(deps.scope, fileId);
  const stored = file ? await deps.storage.get(file.storageKey) : null;
  if (!file || !stored) return { ok: false, error: 'The tender file is no longer stored: upload it again' };
  const read = await readTenderWorkbook(stored.bytes, file.filename);
  return read.ok
    ? { ok: true, sheets: read.value, bytes: stored.bytes, filename: file.filename }
    : { ok: false, error: read.error.message };
}

/** A sheet that holds lanes: rows with several words side by side, not a page of instructions. */
function laneSheet(s: TenderSheet): boolean {
  const wide = s.rows.slice(0, 30).filter((r) => r.filter((c) => c.trim() !== '').length >= 3).length;
  return s.rows.length >= 3 && wide >= 2;
}

/** The price column's currency ("Your rate USD"), else a currency column's first value. */
function currencyOf(sheet: TenderSheet, m: TenderMapping): string | null {
  const header = sheet.rows[m.headerRow] ?? [];
  for (const p of m.prices) {
    const found = CURRENCIES.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(header[p.column] ?? ''));
    if (found) return found;
  }
  if (m.columns.currency !== undefined) {
    const value = sheet.rows[m.headerRow + 1]?.[m.columns.currency]?.trim().toUpperCase();
    if (value && CURRENCIES.includes(value)) return value;
  }
  return null;
}

export type ParseOutcome =
  | { kind: 'not_found' | 'busy' }
  | { kind: 'failed'; error: string }
  | { kind: 'mapped'; sheets: number; lanes: number };

/** `tender.parse`: read the file and suggest a mapping per lane sheet (02 §3.12 steps 1–2). */
export async function parseTender(deps: TenderDeps, tenderId: string): Promise<ParseOutcome> {
  const { scope, now } = deps;
  const found = await tendersRepo.getTender(scope, tenderId);
  if (!found) return { kind: 'not_found' };
  if (
    !(await tendersRepo.moveTender(scope, tenderId, {
      from: ['uploaded', 'parsing', 'failed'],
      to: 'parsing',
      now,
    }))
  )
    return { kind: 'busy' };
  const book = await workbookOf(deps, found.tender.fileId);
  if (!book.ok) {
    await tendersRepo.moveTender(scope, tenderId, {
      from: ['parsing'],
      to: 'failed',
      error: book.error,
      now,
    });
    return { kind: 'failed', error: book.error };
  }
  const candidates = book.sheets.filter(laneSheet).slice(0, 5);
  if (candidates.length === 0) {
    const error = 'No sheet in this file looks like a list of lanes';
    await tendersRepo.moveTender(scope, tenderId, { from: ['parsing'], to: 'failed', error, now });
    return { kind: 'failed', error };
  }
  const customerName = found.customerName ? displayOrganizationName(found.customerName) : null;
  const mappings: TenderMapping[] = [];
  const suggestions: tendersRepo.TenderMappingState['suggestions'] = [];
  const sheets: tendersRepo.TenderMappingState['sheets'] = [];
  let currency: string | null = null;
  let lanes = 0;
  for (const sheet of candidates) {
    const answer = await callAi(deps.ai, {
      ctx: aiCtx(deps),
      promptKey: 'tender.map_columns',
      input: { sheets: mappingInput([sheet]), customerName },
      subject: { type: 'tender', id: tenderId },
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    if (!answer.ok && answer.error.retryable) throw new AiUnavailable(answer.error.message);
    // Without a suggestion the sheet is still offered: a person maps its columns by hand.
    const suggestion = answer.ok
      ? answer.data
      : {
          sheet: sheet.name,
          headerRow: 0,
          dataStartRow: 1,
          columns: [],
          outputColumns: { price: null, transit: null },
          notes: null,
        };
    const headerRow = Math.min(Math.max(0, suggestion.headerRow), sheet.rows.length - 1);
    const headers = sheet.rows[headerRow] ?? [];
    const mapping = mappingFromSuggestion(
      { ...suggestion, sheet: sheet.name, headerRow },
      headers,
      sheet.rows,
    );
    sheets.push({
      name: sheet.name,
      headerRow,
      headers,
      rows: sheet.rows.length,
      // The first ten rows under the header, cut short: the review step's preview.
      preview: sheet.rows.slice(headerRow + 1, headerRow + 11).map((r) => r.map((c) => c.slice(0, 40))),
      top: sheet.rows.slice(0, 25).map((r) => r.map((c) => c.slice(0, 40))),
    });
    suggestions.push({
      sheet: sheet.name,
      confidence: Object.fromEntries(suggestion.columns.map((c) => [String(c.index), c.confidence])),
      notes: answer.ok
        ? suggestion.notes
        : 'The AI could not suggest columns for this sheet: choose them below.',
    });
    // A sheet with places and a price column is priced unless the person drops it.
    if (
      mapping.columns.origin !== undefined &&
      mapping.columns.destination !== undefined &&
      mapping.prices.length
    ) {
      mappings.push(mapping);
      currency ??= currencyOf(sheet, mapping);
      lanes += lanesFromRows(sheet.rows, sheet.rowNumbers, mapping).length;
    }
  }
  await tendersRepo.saveMapping(scope, tenderId, {
    state: { sheets, suggestions, mappings, confirmed: false },
    currency,
    laneCount: lanes,
    now,
  });
  return { kind: 'mapped', sheets: mappings.length, lanes };
}

interface Place {
  code: string | null;
  how: 'code' | 'ai' | 'none';
}

/** Every distinct place of the lanes: by code first, then the AI among code's candidates, in batches. */
async function resolvePlaces(
  deps: TenderDeps,
  tenderId: string,
  lanes: TenderLaneDraft[],
): Promise<Map<string, Place>> {
  const places = new Map<string, Place>();
  const ask: Array<{
    key: string;
    text: string;
    country: string | null;
    mode: 'air' | 'sea' | 'road' | null;
    candidates: ReturnType<typeof locodeCandidates>;
  }> = [];
  for (const l of lanes) {
    for (const [text, countryText] of [
      [l.originText, l.originCountry ?? null],
      [l.destinationText, l.destinationCountry ?? null],
    ] as const) {
      const key = placeKey(text, countryText, l.mode);
      if (places.has(key)) continue;
      const byCode = l.mode ? resolveLocation(text, l.mode) : null;
      if (byCode) {
        places.set(key, { code: byCode, how: 'code' });
        continue;
      }
      const country = countryText ? countryIn(countryText) : null;
      const kind = l.mode === 'air' ? 'air' : l.mode === 'road' ? 'road' : l.mode ? 'sea' : null;
      const candidates = locodeCandidates(text, { countryHint: country, mode: kind, limit: 5 });
      places.set(key, { code: null, how: 'none' });
      if (candidates.length) ask.push({ key, text, country, mode: kind, candidates });
    }
  }
  for (let i = 0; i < ask.length; i += LOCATION_BATCH) {
    const batch = ask.slice(i, i + LOCATION_BATCH);
    const answer = await callAi(deps.ai, {
      ctx: aiCtx(deps),
      promptKey: 'tender.normalize_locations',
      input: {
        items: batch.map((b, j) => ({
          id: `p${i + j + 1}`,
          text: b.text,
          countryHint: b.country,
          candidates: b.candidates.map((c) => ({ code: c.code, name: c.name, country: c.country })),
        })),
      },
      subject: { type: 'tender', id: tenderId },
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    if (!answer.ok && answer.error.retryable) throw new AiUnavailable(answer.error.message);
    if (!answer.ok) continue;
    for (const item of answer.data.items) {
      const b = batch[Number(item.id.slice(1)) - i - 1];
      // Below "accepted" (06 §8.3) the place stays unclear: a gap a person resolves.
      if (
        b &&
        item.code &&
        item.confidence >= DEFAULT_AI_THRESHOLDS.accepted &&
        b.candidates.some((c) => c.code === item.code)
      )
        places.set(b.key, { code: item.code, how: 'ai' });
    }
  }
  return places;
}

const placeKey = (text: string, country: string | null, mode: string | null) =>
  `${mode ?? ''}|${text.trim().toLowerCase()}|${(country ?? '').trim().toLowerCase()}`;

export type PriceOutcome =
  | { kind: 'not_found' | 'busy' }
  | { kind: 'failed'; error: string }
  | { kind: 'priced'; lanes: number; priced: number; gaps: number };

/** `tender.price`: every lane priced or a gap (02 §3.12 steps 3–6), then the filled file. */
export async function priceTender(deps: TenderDeps, tenderId: string): Promise<PriceOutcome> {
  const { scope, rules, now } = deps;
  const found = await tendersRepo.getTender(scope, tenderId);
  if (!found) return { kind: 'not_found' };
  const tender = found.tender;
  if (tender.status !== 'pricing') return { kind: 'busy' };
  const state = tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
  const book = await workbookOf(deps, tender.fileId);
  if (!book.ok || !state) {
    const error = book.ok ? 'Confirm the columns first' : book.error;
    await tendersRepo.moveTender(scope, tenderId, { from: ['pricing'], to: 'failed', error, now });
    return { kind: 'failed', error };
  }
  const drafts: Array<TenderLaneDraft & { sheet: string }> = [];
  for (const m of state.mappings) {
    const sheet = book.sheets.find((s) => s.name === m.sheet);
    if (sheet)
      drafts.push(...lanesFromRows(sheet.rows, sheet.rowNumbers, m).map((l) => ({ ...l, sheet: m.sheet })));
  }
  const places = await resolvePlaces(deps, tenderId, drafts);
  const codeOf = (text: string, country: string | null | undefined, mode: string | null) =>
    places.get(placeKey(text, country ?? null, mode))?.code ?? null;

  const strategy = tender.strategy as unknown as tendersRepo.TenderStrategy;
  const currency = tender.currency ?? (await tenantsRepo.getTenant(scope)).currency;
  const marginRules = await pricingRepo.marginRulesOf(scope);
  const today = localDateString(now, deps.timeZone);
  // One query per mode for every place the tender names.
  const byMode = new Map<string, Awaited<ReturnType<typeof pricingRepo.ratesForLane>>>();
  for (const mode of new Set(
    drafts.map((d) => d.mode).filter((m): m is NonNullable<typeof m> => m !== null),
  )) {
    const ofMode = drafts.filter((d) => d.mode === mode);
    const codes = (pick: (d: (typeof drafts)[number]) => string | null) => [
      ...new Set(ofMode.map(pick).filter((c): c is string => c !== null)),
    ];
    byMode.set(
      mode,
      await pricingRepo.ratesForLane(scope, {
        mode,
        origins: codes((d) => codeOf(d.originText, d.originCountry, d.mode)),
        destinations: codes((d) => codeOf(d.destinationText, d.destinationCountry, d.mode)),
      }),
    );
  }
  const firstRow = new Map<string, number>();
  const priced = new Map<string, ReturnType<typeof priceTenderLane>>();
  const rows: tendersRepo.LaneRow[] = [];
  let pricedCount = 0;
  for (const [i, d] of drafts.entries()) {
    const originCode = codeOf(d.originText, d.originCountry, d.mode);
    const destinationCode = codeOf(d.destinationText, d.destinationCountry, d.mode);
    const laneCurrency = d.currency && /^[A-Z]{3}$/.test(d.currency) ? d.currency : currency;
    const key = `${d.sheet}|${laneKey(d)}|${d.prices.map((p) => p.column).join(',')}|${laneCurrency}`;
    const duplicateOf = firstRow.get(key) ?? null;
    if (duplicateOf === null) firstRow.set(key, d.row);
    // Duplicates are priced once and filled in every row (02 §3.12 edge case).
    let result = priced.get(key);
    if (!result) {
      const markup =
        d.mode && originCode && destinationCode
          ? laneMarkup(
              strategy,
              ruleMarkupFor(
                marginRules,
                { mode: d.mode, customerId: tender.customerId, originCode, destinationCode },
                rules.pricing.defaultMarkupPercent,
              ),
              floorFor(
                marginRules,
                { mode: d.mode, customerId: tender.customerId, originCode, destinationCode },
                rules.pricing.minimumMarginPercent,
              ),
              d.volume,
            )
          : 0;
      result = priceTenderLane({
        mode: d.mode,
        originCode,
        destinationCode,
        equipment: d.equipment,
        bands: d.prices,
        rates: d.mode ? (byMode.get(d.mode) ?? []) : [],
        today,
        // A lane may ask for its own currency (a currency column): it is priced in it (02 §3.12).
        currency: laneCurrency,
        fx: rules.invoices.fx,
        markupPercent: markup,
        roundSellTo: rules.pricing.roundSellTo,
      });
      priced.set(key, result);
    }
    const r = result;
    const ok = r.kind === 'priced';
    if (ok) pricedCount++;
    const notes = ok
      ? [
          r.carrier ?? 'Rate sheet',
          `valid to ${fullDate(r.validTo)}`,
          r.excluded.length ? `excl. ${r.excluded.join(', ')}` : null,
          duplicateOf !== null ? `same lane as row ${duplicateOf}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : [GAP_TEXT[r.reason], r.note, duplicateOf !== null ? `same lane as row ${duplicateOf}` : null]
          .filter(Boolean)
          .join(' · ');
    rows.push({
      sheet: d.sheet,
      rowIndex: d.row,
      originText: d.originText,
      destinationText: d.destinationText,
      originCode,
      destinationCode,
      mode: d.mode,
      equipment: d.equipment,
      volume: d.volume,
      volumeUnit: d.volumeUnit,
      sellPriceMinor: ok ? r.prices[0]!.sellMinor : null,
      costPriceMinor: ok ? r.prices[0]!.costMinor : null,
      currency: ok ? laneCurrency : null,
      source: ok ? 'rate_sheet' : 'gap',
      rateId: ok ? r.rateId : null,
      gapReason: ok ? null : r.reason,
      notes,
      prices: ok ? r.prices : [],
      carrier: ok ? r.carrier : null,
      transitDays: ok ? r.transitDays : null,
      rateValidTo: ok ? r.validTo : null,
      duplicateOfRow: duplicateOf,
    });
    if ((i + 1) % 100 === 0)
      await tendersRepo.setProgress(scope, tenderId, {
        lanes: drafts.length,
        priced: pricedCount,
        gaps: i + 1 - pricedCount,
        now,
      });
  }
  await tendersRepo.saveLanes(scope, tenderId, rows);
  const counts = await tendersRepo.refreshCounts(scope, tenderId, now);
  await buildOutput(deps, tenderId);
  await tendersRepo.moveTender(scope, tenderId, { from: ['pricing'], to: 'review', now });
  const customer = found.customerName ? displayOrganizationName(found.customerName) : 'the customer';
  await recordTask(
    scope,
    {
      roleKey: 'tender_analyst',
      kind: 'tender.price',
      title: `Tender · ${customer}`,
      subjectType: 'tender',
      subjectId: tenderId,
      href: `/app/tenders/${tenderId}`,
      steps: [
        { label: `${counts.lanes} lanes read from the customer’s file`, stage: 'read' },
        { label: `${counts.priced} lanes priced from your rate sheets`, stage: 'rule' },
        {
          label:
            counts.gaps === 0
              ? 'No gaps'
              : `${counts.gaps} ${counts.gaps === 1 ? 'gap' : 'gaps'} for a person`,
          stage: 'check',
        },
        { label: 'Filled copy of the file ready', stage: 'draft' },
      ],
      summary: `${counts.priced} of ${counts.lanes} lanes priced`,
    },
    deps.log,
  );
  await writeAudit(scope, {
    action: 'tender.priced',
    summary: `Tender Analyst priced ${counts.priced} of ${counts.lanes} lanes for ${customer}'s tender (${counts.gaps} ${counts.gaps === 1 ? 'gap' : 'gaps'})`,
    subjectType: 'tender',
    subjectId: tenderId,
    feed: true,
  });
  return { kind: 'priced', ...counts };
}

/**
 * The filled copy of the customer's file (02 §3.12 step 6): prices in their columns (major units, the
 * cell's own format kept), transit days where asked, a "Marsa notes" column and the summary sheet.
 * Written again after every edit, so the download is always what the grid shows.
 */
export async function buildOutput(deps: TenderDeps, tenderId: string): Promise<{ fileId: string } | null> {
  const { scope, now } = deps;
  const found = await tendersRepo.getTender(scope, tenderId);
  if (!found) return null;
  const { tender } = found;
  const state = tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
  const file = await filesRepo.getFile(scope, tender.fileId);
  const stored = file ? await deps.storage.get(file.storageKey) : null;
  if (!state || !file || !stored) return null;
  const lanes = await tendersRepo.allLanes(scope, tenderId);
  const summaryOf = tenderSummary(
    lanes.map((l) => ({
      source: l.source ?? 'gap',
      sellMinor: l.sellPriceMinor === null ? null : Number(l.sellPriceMinor),
      costMinor: l.costPriceMinor === null ? null : Number(l.costPriceMinor),
      currency: l.currency,
      volume: l.volume,
    })),
  );
  const tenant = await tenantsRepo.getTenant(scope);
  const validTo =
    lanes
      .map((l) => l.rateValidTo)
      .filter((v): v is string => v !== null)
      .sort()[0] ?? null;
  const major = (minor: number, currency: string | null) => minor / 10 ** currencyExponent(currency ?? 'USD');
  const summary: Array<[string, string | number]> = [
    ['Tender', tender.name],
    ['Prepared by', `${tenant.name}, ${fullDate(localDateString(now, deps.timeZone))}`],
    ['Lanes', summaryOf.lanes],
    ['Priced', summaryOf.priced],
    ['Gaps (see Marsa notes)', summaryOf.gaps],
    ['Average markup', summaryOf.averageMarkupPercent === null ? '-' : `${summaryOf.averageMarkupPercent}%`],
    ...summaryOf.annualValue.map((v): [string, string | number] => [
      `Annual value (${v.currency || 'no currency'})`,
      Math.round(major(v.amountMinor, v.currency)),
    ]),
    ['Prices valid until', validTo ? fullDate(validTo) : '-'],
  ];
  // Each sheet's fills from the lanes; the file is keyed by what goes into it, so the same lanes give
  // the same file (a rebuilt workbook's bytes differ by their zip timestamps).
  const read = await readTenderWorkbook(stored.bytes, file.filename);
  const outputs = state.mappings.map((m) => {
    const sheetLanes = lanes.filter((l) => l.sheet === m.sheet);
    const sheet = read.ok ? read.value.find((s) => s.name === m.sheet) : undefined;
    const fills: Array<{ row: number; column: number; value: number }> = [];
    for (const l of sheetLanes) {
      // A price typed on a gap or filled by a partner carries column -1: the mapping's column for it.
      (l.prices as Array<{ column: number; sellMinor: number } | null>).forEach((p, i) => {
        const column = p && p.column >= 0 ? p.column : m.prices[i]?.column;
        if (p && column !== undefined)
          fills.push({ row: l.rowIndex, column, value: major(p.sellMinor, l.currency) });
      });
      if (m.columns.transitTime !== undefined && l.transitDays !== null)
        fills.push({ row: l.rowIndex, column: m.columns.transitTime, value: l.transitDays });
    }
    return {
      sheet: m.sheet,
      headerRowNumber: sheet?.rowNumbers[m.headerRow] ?? m.headerRow + 1,
      fills,
      notes: sheetLanes.map((l) => ({ row: l.rowIndex, text: l.notes ?? '' })),
      summary,
    };
  });
  const sha256 = createHash('sha256').update(stored.bytes).update(JSON.stringify(outputs)).digest('hex');
  const storageKey = `generated/${scope.tenantId}/tenders/${tenderId}-${sha256.slice(0, 16)}.xlsx`;
  let size = (await deps.storage.get(storageKey))?.bytes.byteLength ?? null;
  if (size === null) {
    let bytes = stored.bytes;
    for (const output of outputs) {
      const written = await writeTenderOutput(bytes, output);
      if (!written.ok) {
        deps.log?.warn({ event: 'tender.output_failed', tenderId, err: written.error.message });
        return null;
      }
      bytes = written.value.bytes;
    }
    await deps.storage.put(
      storageKey,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    size = bytes.byteLength;
  }
  const fileId = await filesRepo.createGenerated(scope, {
    storageKey,
    filename: file.filename.replace(/\.xlsx$/i, '') + ' - priced.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sizeBytes: size,
    sha256,
  });
  await tendersRepo.setOutput(scope, tenderId, { fileId, now });
  return { fileId };
}
