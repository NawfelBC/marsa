import { titleIsGrounded } from '@marsa/core/brief';
import { chaseSubject, chaseTone } from '@marsa/core/chases';
import type { z } from 'zod';
import { numbersIn } from './evidence';
import type {
  BriefDraft,
  BriefWriteInput,
  ChaseDraft,
  ChaseDraftInput,
  OwnerReplyInput,
  OwnerReplyIntent,
  ReportNarrative,
  ReportNarrativeInput,
} from './schemas/chief';

// Post-checks of the Shipment Controller's and Chief of Staff's prompts (06 §6 step 10, §4.6 numbers in AI
// text): a draft may only use numbers it was given; the tone follows the chase number (code decides);
// brief titles stay grounded in their own facts; an owner's reply can only point at a decision listed.

type Guard = { ok: true } | { ok: false; reason: string };

function numberGuard(written: string, given: string): Guard {
  const allowed = new Set(numbersIn(given));
  const unknown = numbersIn(written).filter((n) => !allowed.has(n));
  return unknown.length
    ? { ok: false, reason: `Numbers not in the input: ${[...new Set(unknown)].join(', ')}` }
    : { ok: true };
}

export function checkChaseDraft(
  data: z.infer<typeof ChaseDraft>,
  input: z.input<typeof ChaseDraftInput>,
): { ok: true; data: z.infer<typeof ChaseDraft> } | { ok: false; reason: string } {
  const given = [
    input.recipient.name,
    input.recipient.contactName ?? '',
    input.signature,
    ...input.shipments.flatMap((s) => [
      s.ref,
      s.route ?? '',
      s.keyDate ?? '',
      ...s.keyRefs,
      ...s.missingDocs,
      s.reason ?? '',
    ]),
  ].join(' ');
  const guard = numberGuard(`${data.subject ?? ''}\n${data.body}`, given);
  if (!guard.ok) return guard;
  if (input.channel === 'whatsapp' && data.body.length > 700) {
    return { ok: false, reason: 'The WhatsApp message is longer than 700 characters' };
  }
  return {
    ok: true,
    data: {
      ...data,
      subject:
        input.channel === 'whatsapp' || data.subject === null
          ? null
          : chaseSubject(
              data.subject,
              input.shipments.map((s) => s.ref),
            ),
      tone: chaseTone(input.chaseNumber),
    },
  };
}

/** A title that is not grounded in its decision's facts is dropped: code then uses the facts. */
export function checkBriefDraft(
  data: z.infer<typeof BriefDraft>,
  input: z.input<typeof BriefWriteInput>,
): z.infer<typeof BriefDraft> {
  const titles = input.decisions.map((d, i) => {
    const t = data.decisionTitles[i];
    return t && titleIsGrounded(t, d.facts) ? t : '';
  });
  const given = [...Object.values(input.metrics).map(String), ...(input.highlights ?? [])].join(' ');
  const highlight = data.highlight && numberGuard(data.highlight, given).ok ? data.highlight : null;
  return { ...data, decisionTitles: titles, highlight };
}

/** An index outside the brief's decisions means nothing; a "yes" with nothing to confirm is not a yes. */
export function checkOwnerReply(
  data: z.infer<typeof OwnerReplyIntent>,
  input: z.input<typeof OwnerReplyInput>,
): z.infer<typeof OwnerReplyIntent> {
  const known =
    data.decisionIndex !== null && input.briefDecisions.some((d) => d.index === data.decisionIndex);
  const out = { ...data, decisionIndex: known ? data.decisionIndex : null };
  if ((data.intent === 'approve' || data.intent === 'reject') && !known && input.briefDecisions.length > 1) {
    // "Approve it" with several decisions listed: code asks which one.
    out.confidence = Math.min(out.confidence, 0.5);
  }
  if (data.intent === 'confirm_yes' || data.intent === 'confirm_no') {
    // A confirmation answers the pending question, whatever item it was about; without one it is not one.
    out.decisionIndex = null;
    if (!input.pendingConfirmation) out.intent = 'other';
  }
  return out;
}

export function checkReportNarrative(
  data: z.infer<typeof ReportNarrative>,
  input: z.input<typeof ReportNarrativeInput>,
): Guard {
  const given = [
    input.period.label,
    ...Object.values(input.metrics),
    ...Object.values(input.previousMetrics ?? {}),
    ...Object.values(input.baseline ?? {}),
    ...input.perCrew.flatMap((c) => [c.crew, c.tasks]),
    ...(input.notableItems ?? []),
  ].join(' ');
  const text = (n: z.infer<typeof ReportNarrative>['en']) =>
    [n.headline, ...n.paragraphs, ...n.highlights].join('\n');
  for (const [lang, n] of [
    ['English', data.en],
    ['Arabic', data.ar],
  ] as const) {
    const guard = numberGuard(text(n), given);
    if (!guard.ok) return { ok: false, reason: `${lang}: ${guard.reason}` };
  }
  return { ok: true };
}
