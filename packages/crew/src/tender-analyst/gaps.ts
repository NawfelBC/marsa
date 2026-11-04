import { draftLanguage } from '@marsa/core/drafts';
import { callAi } from '@marsa/ai';
import { addBusinessHours, convertMinor, selectPartners, servicesFor } from '@marsa/core/freight';
import { displayOrganizationName } from '@marsa/core/names';
import { ASKED_NOTE, canAskPartners, GAP_TEXT, laneMarkup, type GapReason } from '@marsa/core/tender';
import { rateRequestsRepo, tendersRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { deadlineText, procurementSignature } from '../procurement-officer/request-rates';
import { proposeApproval } from '../shared/propose';
import type { TenderDeps } from './pipeline';

// "Send gaps to partners" (02 §3.12 step 5): the lanes with no rate (or an expired one) are grouped by
// where partners are chosen (the origin country of an import into the UAE, the destination country
// otherwise) and each group becomes one rate request for the Procurement Officer, one email per
// partner listing every lane, in one `send_rate_requests` approval. A partner's price fills a group of
// one lane by itself; for a larger group a person types the prices from the reply.

export type GapsOutcome =
  | { kind: 'not_found' }
  | { kind: 'nothing_to_ask' }
  | {
      kind: 'drafted';
      requests: Array<{ ref: string; approvalId: string; lanes: number }>;
      noPartners: string[];
    };

const UNIT_WORD: Record<string, string> = {
  sea_fcl: 'per container',
  sea_lcl: 'per W/M',
  air: 'per kg',
  road: 'per truck',
};

export async function sendGapsToPartners(deps: TenderDeps, tenderId: string): Promise<GapsOutcome> {
  const { scope, rules, now } = deps;
  const found = await tendersRepo.getTender(scope, tenderId);
  if (!found) return { kind: 'not_found' };
  const lanes = (await tendersRepo.allLanes(scope, tenderId)).filter(canAskPartners);
  if (lanes.length === 0) return { kind: 'nothing_to_ask' };
  const countryOf = (l: (typeof lanes)[number]) =>
    (l.destinationCode!.startsWith('AE') ? l.originCode! : l.destinationCode!).slice(0, 2);
  const groups = new Map<string, typeof lanes>();
  for (const l of lanes) groups.set(countryOf(l), [...(groups.get(countryOf(l)) ?? []), l]);

  const candidates = (await rateRequestsRepo.partnerCandidates(scope)).filter((c) => c.emails.length > 0);
  const tenant = await tenantsRepo.getTenant(scope);
  const signature = await procurementSignature(scope, rules, tenant.name);
  const g = rules.general;
  const deadline = addBusinessHours(now, rules.procurement.responseDeadlineBusinessHours, {
    timeZone: deps.timeZone,
    workingDays: g.workingDays,
    publicHolidays: g.publicHolidays,
    workdayStart: g.workdayStart,
    workdayEnd: g.workdayEnd,
  });
  const deadlineWords = deadlineText(deadline, now, deps.timeZone);
  const customer = found.customerName ? displayOrganizationName(found.customerName) : 'a customer';
  const out: Array<{ ref: string; approvalId: string; lanes: number }> = [];
  const noPartners: string[] = [];
  for (const [country, all] of groups) {
    const picked = selectPartners(
      candidates.map((c) => ({
        id: c.id,
        name: c.name,
        country: c.country,
        tags: c.tags,
        responseRate: c.responseRate,
        medianReplyHours: null,
        winShare: null,
        preferred: c.tags.includes('preferred'),
      })),
      country,
      rules.procurement.partnersPerRequest,
      // Tender lanes are priced port to port; road lanes need a trucking partner.
      servicesFor({}, all[0]?.mode ?? null),
    );
    if (picked.handToPerson || picked.partners.length === 0) {
      noPartners.push(country);
      continue;
    }
    // The lanes are claimed before anything is drafted: a second click finds them taken.
    const claimed = new Set(
      await tendersRepo.claimForAsking(
        scope,
        all.map((l) => l.id),
      ),
    );
    const group = all.filter((l) => claimed.has(l.id));
    if (group.length === 0) continue;
    const lines = group.map(
      (l) =>
        `${l.originText} to ${l.destinationText}: ${l.equipment ?? l.mode}${l.volume !== null ? `, about ${l.volume} a year` : ''}`,
    );
    const first = group[0]!;
    const origins = [...new Set(group.map((l) => l.originText))];
    const destinations = [...new Set(group.map((l) => l.destinationText))];
    const request = await rateRequestsRepo.createRateRequest(scope, {
      quoteId: null,
      lane: {
        mode: first.mode,
        originCode: first.originCode,
        destinationCode: first.destinationCode,
        origin: origins.join(', '),
        destination: destinations.join(', '),
        tenderId,
        tenderLaneIds: group.map((l) => l.id),
      },
      cargo: { tenderLanes: lines, unit: UNIT_WORD[first.mode!] ?? 'per unit' },
      deadlineAt: deadline,
      partnerIds: picked.partners.map((p) => p.id),
      now,
    });
    const tag = `[${request.ref}]`;
    const cargoText = `${group.length === 1 ? 'a tender lane' : `${group.length} tender lanes`}, price ${UNIT_WORD[first.mode!] ?? 'per unit'}: ${lines.join('; ')}`;
    const requests = [];
    let firstAiCall: string | null = null;
    for (const partner of picked.partners) {
      const info = candidates.find((c) => c.id === partner.id)!;
      const language = draftLanguage(rules, info.preferredLanguage);
      const drafted = await callAi(deps.ai, {
        ctx: {
          tenantId: scope.tenantId,
          traceId: scope.ctx.traceId,
          crewRoleKey: 'procurement_officer',
          anchor: deps.anchor ?? null,
        },
        promptKey: 'rates.draft_request',
        input: {
          partner: { name: partner.name, contactName: null, language, type: 'Overseas agent' },
          lane: {
            origin: origins.join(', '),
            destination: destinations.join(', '),
            scope: 'port to port',
            mode: 'as in the tender lanes',
          },
          cargo: cargoText,
          service: `freight only, for ${customer}'s annual tender`,
          facts: [],
          ask: ['An all-in price per lane', 'Currency and validity date', 'Transit time'],
          deadline: deadlineWords,
          requestRef: tag,
          signature,
          styleSample: null,
        },
        subject: { type: 'tender', id: tenderId },
        memoryScope: { organizationId: partner.id },
        // The deadline is clock time: offline, the written request below goes out (as for quotes).
        fallbackWhenNotRecorded: true,
        ...(deps.jobId ? { jobId: deps.jobId } : {}),
      });
      firstAiCall ??= drafted.ok ? drafted.aiCallId : null;
      const subject = drafted.ok ? drafted.data.subject : `${tag} Rate request: tender lanes`;
      const body = drafted.ok
        ? drafted.data.body
        : [
            `Dear ${partner.name} team,`,
            '',
            `Please quote ${UNIT_WORD[first.mode!] ?? 'per unit'} for these lanes of an annual tender:`,
            ...lines.map((l) => `- ${l}`),
            '',
            `Please reply by ${deadlineWords} with the price, currency, validity and transit time for each lane.`,
            '',
            signature,
          ].join('\n');
      requests.push({
        partnerOrganizationId: partner.id,
        message: {
          channel: 'email' as const,
          fromMailboxId: null,
          to: [{ email: info.emails[0]!, name: partner.name, contactId: null }],
          subject: subject.includes(tag) ? subject : `${tag} ${subject}`,
          body,
          language,
        },
      });
    }
    const approval = await proposeApproval(
      { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
      {
        crewRoleKey: 'procurement_officer',
        kind: 'send_rate_requests',
        title: `Ask ${requests.length} partners for ${group.length} tender ${group.length === 1 ? 'lane' : 'lanes'} (${country})`,
        summary: `${found.tender.name} · reply by ${deadlineWords}`,
        payload: { rateRequestId: request.id, requests },
        evidence: { ref: request.ref, partners: picked.partners.map((p) => p.name), lanes: lines },
        subjectType: 'rate_request',
        subjectId: request.id,
        idempotencyKey: `send_rate_requests:${request.id}`,
        aiCallId: firstAiCall,
        auditSummary: `Tender Analyst asked partners for ${group.length} tender ${group.length === 1 ? 'lane' : 'lanes'} (${request.ref})`,
      },
    );
    await tendersRepo.markAsked(
      scope,
      group.map((l) => l.id),
      `${ASKED_NOTE} (${request.ref}) · ${GAP_TEXT[first.gapReason as GapReason]}`,
    );
    out.push({ ref: request.ref, approvalId: approval.id, lanes: group.length });
  }
  if (out.length === 0)
    return noPartners.length ? { kind: 'drafted', requests: [], noPartners } : { kind: 'nothing_to_ask' };
  await writeAudit(scope, {
    action: 'rate_request.drafted',
    summary: `Tender Analyst sent ${lanes.length} gap ${lanes.length === 1 ? 'lane' : 'lanes'} to partners in ${out.length} ${out.length === 1 ? 'request' : 'requests'}`,
    subjectType: 'tender',
    subjectId: tenderId,
    feed: true,
  });
  return { kind: 'drafted', requests: out, noPartners };
}

/**
 * A partner's price for a tender request (02 §3.12: "answers fill lanes"): a request for one lane is
 * filled at the partner's price with the tender's markup; a larger group waits for a person.
 */
export async function fillGapFromReply(
  deps: Pick<TenderDeps, 'scope' | 'rules' | 'now'>,
  input: {
    lane: Record<string, unknown>;
    partnerName: string;
    ref: string;
    totalMinor: number | null;
    currency: string | null;
    validUntil: string | null;
    transitDays: number | null;
  },
): Promise<number> {
  const laneIds = Array.isArray(input.lane.tenderLaneIds) ? (input.lane.tenderLaneIds as string[]) : [];
  const tenderId = typeof input.lane.tenderId === 'string' ? input.lane.tenderId : null;
  if (!tenderId || laneIds.length !== 1 || input.totalMinor === null || !input.currency) return 0;
  const { scope } = deps;
  const found = await tendersRepo.getTender(scope, tenderId);
  if (!found) return 0;
  const currency = found.tender.currency ?? input.currency;
  const cost = convertMinor(input.totalMinor, input.currency, currency, deps.rules.invoices.fx);
  if (cost === null) return 0;
  const strategy = found.tender.strategy as unknown as tendersRepo.TenderStrategy;
  const [lane] = (await tendersRepo.allLanes(scope, tenderId)).filter((l) => laneIds.includes(l.id));
  const markup = laneMarkup(
    strategy,
    deps.rules.pricing.defaultMarkupPercent,
    deps.rules.pricing.minimumMarginPercent,
    lane?.volume ?? null,
  );
  // One price only: a lane priced per weight band or per size waits for a person.
  const state = found.tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
  const mapping = state?.mappings.find((m) => m.sheet === lane?.sheet);
  if (!lane || (mapping && mapping.prices.length > 1)) return 0;
  // Rounded as the engine rounds: whole units for a container or a truck, cents per kg or W/M (B72).
  const exact = (cost * (100 + markup)) / 100;
  const step = deps.rules.pricing.roundSellTo * 100;
  const sell =
    lane.mode === 'air' || lane.mode === 'sea_lcl'
      ? Math.floor(exact + 0.5 + 1e-9)
      : Math.floor(exact / step + 0.5 + 1e-9) * step;
  return tendersRepo.fillFromPartner(scope, {
    laneIds,
    costMinor: cost,
    sellMinor: sell,
    currency,
    note: `${input.partnerName} (${input.ref})${input.validUntil ? ` · valid to ${input.validUntil}` : ''}`,
    transitDays: input.transitDays,
    validTo: input.validUntil,
    now: deps.now,
  });
}
