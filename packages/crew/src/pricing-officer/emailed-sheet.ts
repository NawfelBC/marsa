import { callAi, type AiRuntime } from '@marsa/ai';
import {
  checkedAiRow,
  serviceFromSource,
  type SheetObservation,
  laneBackedBySource,
  priceBackedBySource,
  ratesFromObservations,
  SHEET_MODE_WORDS,
  type EmailedSheetResult,
} from '@marsa/core/freight';
import { normaliseObservation, reachesCrew } from '@marsa/core/rate-memory';
import type { Rules } from '@marsa/core/rules';
import { aiThresholds } from '@marsa/core/thresholds';
import { localDateString } from '@marsa/core/time';
import { filesRepo, inboxRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { coordinatorSettings } from '../operations-coordinator/settings';
import { counterpartOf } from '../rate-memory/history';
import { sheetObservations, toExtracted } from '../rate-memory/observe';
import { attachmentText } from '../shared/attachments';
import { crewTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';

// ratesheet.propose (B281): an attachment the Documentation Officer identified as a rate sheet becomes
// "Import this rate sheet?" for a person. A sheet a saved mapping fits is read by the import's own parser;
// any other (Excel, CSV, PDF) is read by the AI with a source quote per price, then normalised and checked
// by core, as for rate memory. Only the rows code accepts are offered, exactly as they will be imported.
// Nothing is priced or stored as a rate before the approval.

export interface EmailedSheetDeps {
  scope: TenantDb;
  ai: AiRuntime;
  storage: FileStorage;
  notifier: Notifier;
  rules: Rules;
  /** The tenant's business now (the sheet's "today"). */
  now: Date;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export type EmailedSheetOutcome =
  | { kind: 'skipped'; reason: 'not_found' | 'not_live' | 'not_a_sheet' | 'ai_unusable' }
  | { kind: 'nothing'; skipped: EmailedSheetResult['skipped'] }
  | { kind: 'proposed'; approvalId: string; rates: number; created: boolean };

const SHEET = /\.(xlsx|csv)$/i;
const READABLE = /\.(xlsx|csv|xls|pdf)$/i;

export async function proposeEmailedSheet(
  deps: EmailedSheetDeps,
  input: { fileId: string },
): Promise<EmailedSheetOutcome> {
  const { scope } = deps;
  const file = await filesRepo.getFile(scope, input.fileId);
  if (!file?.messageId) return { kind: 'skipped', reason: 'not_found' };
  if (file.docType !== 'rate_sheet' || !READABLE.test(file.filename))
    return { kind: 'skipped', reason: 'not_a_sheet' };
  const m = await inboxRepo.getForProcessing(scope, file.messageId);
  if (!m) return { kind: 'skipped', reason: 'not_found' };
  if (!reachesCrew(m.source) || m.direction !== 'inbound') return { kind: 'skipped', reason: 'not_live' };

  const task = await crewTask(
    scope,
    {
      roleKey: 'pricing_officer',
      kind: 'ratesheet.read',
      title: `Rate sheet · ${file.filename}`,
      subjectType: 'file',
      subjectId: file.id,
      href: `/app/inbox/${m.id}`,
    },
    deps.log,
  );
  try {
    const today = localDateString(deps.now, deps.timeZone);
    const maxAgeDays = deps.rules.pricing.rateMemory.maxAgeDays;
    const tenant = await tenantsRepo.getTenant(scope);
    const accepted = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds).accepted;

    // Code first: a saved mapping with a currency column reads the sheet without the AI.
    let observations: SheetObservation[] | null = SHEET.test(file.filename)
      ? await sheetObservations(
          { scope, ai: deps.ai, storage: deps.storage, timeZone: deps.timeZone },
          { id: file.id, filename: file.filename, storageKey: file.storageKey },
          today,
          maxAgeDays,
        )
      : null;
    let aiCallId: string | null = null;
    let unverified = 0;
    if (!observations?.length) {
      const settings = coordinatorSettings(await tenantsRepo.crewSettings(scope, 'operations_coordinator'));
      const party = await counterpartOf(scope, m.fromAddress, settings.freeMailDomains);
      const text = await attachmentText(scope, deps.storage, m.id, { only: [file.id] });
      const extracted = await callAi(deps.ai, {
        ctx: {
          tenantId: scope.tenantId,
          traceId: scope.ctx.traceId,
          crewRoleKey: 'pricing_officer',
          anchor: deps.anchor ?? null,
        },
        promptKey: 'rates.extract_observations',
        input: {
          direction: 'inbound',
          counterpart: { role: party.kind, name: party.name },
          from: { address: m.fromAddress, name: m.fromName },
          subject: m.subject,
          bodyText: (m.bodyText ?? '').slice(0, 4_000),
          attachmentsText: text,
          messageDate: today,
        },
        subject: { type: 'file', id: file.id },
        ...(deps.jobId ? { jobId: deps.jobId } : {}),
        memoryScope: { organizationId: party.organizationId },
        readOnly: true,
      });
      if (!extracted.ok) {
        if (extracted.error.retryable)
          throw new Error(`rates.extract_observations: ${extracted.error.message}`);
        await task.done('Could not read the sheet · left for a person');
        return { kind: 'skipped', reason: 'ai_unusable' };
      }
      aiCallId = extracted.aiCallId;
      const read = extracted.data.observations
        // Only what was read from the attachment itself, not prices quoted in the email's text.
        .filter((o) => o.foundIn === 'attachment')
        .flatMap((o) => {
          const n = normaliseObservation(toExtracted(o));
          return n.ok ? [n.observation] : [];
        });
      // A price is offered only when its quote is in the sheet and carries that number (checked by code).
      observations = read
        .filter((o) => priceBackedBySource(o, text ?? '') && laneBackedBySource(o, text ?? ''))
        .map((o) => ({
          ...checkedAiRow(o),
          // A truck's type, read by code from the price's own line of the sheet (B282).
          service: o.mode === 'road' ? serviceFromSource(o, text ?? '') : null,
        }));
      unverified = read.length - observations.length;
    }
    await task.step(
      `Read ${observations.length} ${observations.length === 1 ? 'price' : 'prices'} in ${file.filename}`,
      {
        stage: 'extract',
        refs: [{ kind: 'record', type: 'file', id: file.id, label: file.filename }],
      },
    );

    const result = ratesFromObservations(observations, { today, maxAgeDays, accepted });
    if (unverified > 0) result.skipped.unverified = unverified;
    const total = result.sheets.reduce((n, s) => n + s.rates.length, 0);
    if (total === 0) {
      await task.done('No usable rates in the sheet · nothing to import');
      return { kind: 'nothing', skipped: result.skipped };
    }
    const base = file.filename.replace(/\.[a-z0-9]+$/i, '').slice(0, 80);
    const sender = m.fromName ?? m.fromAddress ?? 'an email';
    const sheets = result.sheets.map((s) => ({
      name: (result.sheets.length > 1 ? `${base} · ${SHEET_MODE_WORDS[s.mode]}` : base).slice(0, 120),
      mode: s.mode,
      currency: s.currency,
      validFrom: s.validFrom,
      validTo: s.validTo,
      lanes: s.lanes,
      validToDefaulted: s.validToDefaulted,
      rates: s.rates,
    }));
    const lanes = sheets.reduce((n, s) => n + s.lanes, 0);
    const skippedCount = Object.values(result.skipped).reduce((n, v) => n + (v ?? 0), 0) + result.truncated;
    await task.step(
      `${total} ${total === 1 ? 'rate' : 'rates'} on ${lanes} ${lanes === 1 ? 'lane' : 'lanes'} ready to import${skippedCount ? ` · ${skippedCount} left out` : ''}`,
      { stage: 'check' },
    );
    const proposed = await proposeApproval(
      {
        scope,
        notifier: deps.notifier,
        rules: deps.rules,
        now: deps.now,
        ...(deps.log ? { log: deps.log } : {}),
      },
      {
        crewRoleKey: 'pricing_officer',
        kind: 'import_rate_sheet',
        title: `Import this rate sheet? ${file.filename}`,
        summary: `From ${sender}: ${total} ${total === 1 ? 'rate' : 'rates'} on ${lanes} ${lanes === 1 ? 'lane' : 'lanes'} (${sheets.map((s) => SHEET_MODE_WORDS[s.mode]).join(', ')}), valid until ${sheets
          .map((s) => s.validTo)
          .sort()
          .at(
            -1,
          )}${sheets.some((s) => s.validToDefaulted) ? ' (no end date in the sheet: the default period)' : ''}`,
        payload: { messageId: m.id, fileId: file.id, filename: file.filename.slice(0, 255), sheets },
        evidence: {
          emailedSheet: {
            from: sender,
            readBy: aiCallId ? 'ai' : 'mapping',
            skipped: result.skipped,
            truncated: result.truncated,
            quotes: observations
              .filter((o) => o.evidence.price?.quote)
              .slice(0, 50)
              .map((o) => ({
                lane: `${o.originCode ?? o.originText} → ${o.destinationCode ?? o.destinationText}`,
                quote: o.evidence.price!.quote,
              })),
          },
        },
        subjectType: 'file',
        subjectId: file.id,
        idempotencyKey: `import_rate_sheet:${file.id}`,
        aiCallId,
        auditSummary: `Pricing Officer offered ${file.filename} for import (${total} rates)`,
      },
    );
    await task.waiting(proposed.id, 'Asked you to import the rate sheet');
    return { kind: 'proposed', approvalId: proposed.id, rates: total, created: proposed.created };
  } catch (error) {
    await task.failed();
    throw error;
  }
}
