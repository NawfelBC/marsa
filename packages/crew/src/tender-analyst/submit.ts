import { draftLanguage } from '@marsa/core/drafts';
import { callAi } from '@marsa/ai';
import { fullDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { approvalsRepo, organizationsRepo, tenantsRepo, tendersRepo, usersRepo } from '@marsa/db';
import { AiUnavailable } from '../operations-coordinator/process-message';
import { proposeApproval } from '../shared/propose';
import { buildOutput, type TenderDeps } from './pipeline';

// The submission (02 §3.12 step 7): the filled file attached to a cover email drafted by the AI
// (`tender.draft_cover`), as a `submit_tender` approval a manager decides. Nothing leaves from here.

export type SubmitOutcome =
  { kind: 'not_found' | 'not_ready' | 'no_contact' } | { kind: 'drafted'; approvalId: string };

const ASSUMPTIONS = [
  'Prices are per unit as shown in the file, ocean or air freight to the named port or airport',
  'Subject to equipment and space availability at booking',
];
const EXCLUSIONS = [
  'Duties, taxes and customs inspections',
  'Destination charges unless stated in the notes',
];

export async function prepareSubmission(
  deps: TenderDeps & { userId: string | null },
  tenderId: string,
): Promise<SubmitOutcome> {
  const { scope, rules, now } = deps;
  const found = await tendersRepo.getTender(scope, tenderId);
  if (!found) return { kind: 'not_found' };
  const { tender } = found;
  if (tender.status !== 'review' && tender.status !== 'completed') return { kind: 'not_ready' };
  // The file as the grid shows it now.
  const output = await buildOutput(deps, tenderId);
  if (!output || !tender.customerId) return { kind: output ? 'no_contact' : 'not_ready' };
  // A submission still waiting with another file (prices changed since): withdrawn, drafted again.
  const waiting = await tendersRepo.pendingSubmission(scope, tenderId);
  if (waiting && waiting.fileId === output.fileId) return { kind: 'drafted', approvalId: waiting.id };
  if (
    waiting &&
    !(await approvalsRepo.cancelApproval(
      scope,
      waiting.id,
      'The prices changed: a new submission is drafted',
      now,
    ))
  )
    return { kind: 'drafted', approvalId: waiting.id };
  const contacts = await organizationsRepo.listContacts(scope, tender.customerId);
  const contact =
    contacts.find((c) => c.isPrimary && c.email && !c.optedOutAt) ??
    contacts.find((c) => c.email && !c.optedOutAt);
  const org = await organizationsRepo.getOrganization(scope, tender.customerId);
  const email = contact?.email ?? org?.emails[0] ?? null;
  if (!email || !org) return { kind: 'no_contact' };
  const counts = await tendersRepo.refreshCounts(scope, tenderId, now);
  const lanes = await tendersRepo.allLanes(scope, tenderId);
  const validTo =
    lanes
      .map((l) => l.rateValidTo)
      .filter((v): v is string => v !== null)
      .sort()[0] ?? null;
  const tenant = await tenantsRepo.getTenant(scope);
  const user = deps.userId ? await usersRepo.getUser(scope, deps.userId) : null;
  const signature = user ? `${user.name}\n${tenant.name}` : tenant.name;
  const name = displayOrganizationName(org.name);
  const language = draftLanguage(rules, org.preferredLanguage);
  const drafted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'tender_analyst',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'tender.draft_cover',
    input: {
      customer: { name, contactName: contact?.name ?? null, language },
      tender: {
        name: tender.name,
        laneCount: counts.lanes,
        pricedCount: counts.priced,
        gapCount: counts.gaps,
        validUntil: validTo ? fullDate(validTo) : null,
        currency: tender.currency,
      },
      assumptions: ASSUMPTIONS,
      exclusions: EXCLUSIONS,
      signature,
    },
    subject: { type: 'tender', id: tenderId },
    memoryScope: { organizationId: org.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!drafted.ok && drafted.error.retryable) throw new AiUnavailable(drafted.error.message);
  const draft = drafted.ok
    ? drafted.data
    : {
        subject: `${tender.name}: our offer`,
        body: [
          `Dear ${contact?.name ?? `${name} team`},`,
          '',
          `Thank you for inviting us to ${tender.name}. We have priced ${counts.priced} of ${counts.lanes} lanes; the completed file is attached.`,
          ...(counts.gaps
            ? ['The remaining lanes are being checked with our partners and will follow.']
            : []),
          '',
          signature,
        ].join('\n'),
      };
  const filename = (found.filename ?? 'Tender.xlsx').replace(/\.xlsx$/i, '') + ' - priced.xlsx';
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'tender_analyst',
      kind: 'submit_tender',
      title: `Submit ${tender.name} to ${name}`,
      summary: `${counts.priced} of ${counts.lanes} lanes priced${counts.gaps ? ` · ${counts.gaps} gaps` : ''}`,
      payload: {
        tenderId,
        fileId: output.fileId,
        message: {
          channel: 'email',
          fromMailboxId: await tenantsRepo.mailboxFor(scope, 'quotes'),
          to: [{ email, name: contact?.name ?? name, contactId: contact?.id ?? null }],
          subject: draft.subject,
          body: draft.body,
          language,
          attachments: [{ fileId: output.fileId, filename }],
        },
      },
      evidence: { lanes: counts.lanes, priced: counts.priced, gaps: counts.gaps, validUntil: validTo },
      subjectType: 'tender',
      subjectId: tenderId,
      organizationId: org.id,
      idempotencyKey: `submit_tender:${tenderId}`,
      ...(drafted.ok ? { aiCallId: drafted.aiCallId } : {}),
      auditSummary: `Tender Analyst prepared ${tender.name} for ${name}: ${counts.priced} of ${counts.lanes} lanes priced`,
    },
  );
  return { kind: 'drafted', approvalId: result.id };
}
