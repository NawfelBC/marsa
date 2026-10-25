import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { aiRefKind } from '@marsa/core/linking';
import { extractReferences, stripQuotedHistory } from '@marsa/core/ref-extract';
import { CLASSIFY_EMAILS } from '../src/golden/classify';
import {
  BRIEF_CASES,
  BRIEF_METRICS,
  CHASE_CASES,
  CHASE_SIGNATURE,
  NARRATIVE_CASES,
  OWNER_DECISIONS,
  OWNER_PENDING_QUESTION,
  OWNER_REPLY_CASES,
} from '../src/golden/chief';
import { LINK_CASES, LINK_SHIPMENTS } from '../src/golden/link';

// `pnpm fixtures:generate`: writes the generated golden cases (10-testing §4.1) from the data in
// src/golden. Deterministic: the same data always writes the same files. The regex references in each
// message.classify input come from the production extractor, exactly as the Operations Coordinator
// passes them. Hand-made cases (message.classify 001–013) are kept; their expectations are aligned
// with 10-testing §4.3 (classification is not a critical field: 95%, references are: 98%).

const GOLDEN = new URL('../golden/', import.meta.url).pathname;
const FIRST_GENERATED = 14;

const write = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

function classify() {
  const dir = join(GOLDEN, 'message.classify');
  let arabicOrMixed = 0;
  for (const name of readdirSync(dir)) {
    const n = Number(name.slice(0, 3));
    if (n >= FIRST_GENERATED) rmSync(join(dir, name), { recursive: true });
    else if (n > 0) {
      const path = join(dir, name, 'expected.json');
      const expected = JSON.parse(readFileSync(path, 'utf8')) as {
        fields: Record<string, { critical?: boolean; value?: unknown }>;
      };
      if (expected.fields.classification) delete expected.fields.classification.critical;
      if (expected.fields.language && expected.fields.language.value !== 'en') arabicOrMixed++;
      write(path, expected);
    }
  }
  CLASSIFY_EMAILS.forEach((e, i) => {
    const folder = join(dir, `${String(FIRST_GENERATED + i).padStart(3, '0')}-${e.slug}`);
    mkdirSync(folder, { recursive: true });
    const body = stripQuotedHistory(e.body, { subject: e.subject }) || e.body;
    const attachments = (e.attachments ?? []).map(([filename, mimeType, sizeBytes]) => ({
      filename,
      mimeType,
      sizeBytes,
    }));
    const refs = extractReferences([e.subject, body, ...attachments.map((a) => a.filename)].join('\n'), {
      tenantPrefix: 'KCS',
    });
    write(join(folder, 'input.json'), {
      channel: 'email',
      mailboxPurpose: e.purpose,
      from: { address: e.from[0], name: e.from[1] },
      subject: e.subject,
      bodyText: body.slice(0, 8000),
      attachments,
      regexReferences: refs.map((r) => ({ kind: aiRefKind(r.kind), value: r.value })),
    });
    const fields: Record<string, unknown> = {
      classification: { value: e.expect.classification, scorer: 'exact' },
      language: { value: e.expect.language, scorer: 'exact' },
      isAutoReply: { value: e.expect.isAutoReply ?? false, scorer: 'exact' },
    };
    if (e.expect.references)
      fields.references = { value: e.expect.references, scorer: 'setMatch', critical: true };
    if (e.expect.language !== 'en') arabicOrMixed++;
    write(join(folder, 'expected.json'), { fields, tags: [e.expect.language, e.expect.classification] });
  });
  const total = CLASSIFY_EMAILS.length + FIRST_GENERATED - 1;
  return { total, arabicOrMixed };
}

function link() {
  const dir = join(GOLDEN, 'message.link_shipment');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  LINK_CASES.forEach((c, i) => {
    const folder = join(dir, `${String(i + 1).padStart(3, '0')}-${c.slug}`);
    mkdirSync(folder, { recursive: true });
    const candidates = c.candidates.map((key) => {
      const s = LINK_SHIPMENTS[key];
      if (!s) throw new Error(`Unknown shipment ${key} in ${c.slug}`);
      return {
        shipmentId: s.shipmentId,
        ref: s.ref,
        customer: s.customer,
        route: s.route,
        mode: s.mode,
        eta: s.eta,
        keyRefs: s.keyRefs,
      };
    });
    if (candidates.length > 10) throw new Error(`${c.slug}: more than 10 candidates`);
    const expected = c.expect === null ? null : LINK_SHIPMENTS[c.expect]!.shipmentId;
    write(join(folder, 'input.json'), {
      message: {
        subject: c.message.subject,
        summary: c.message.summary,
        from: { address: c.message.from[0], name: c.message.from[1] },
        references: c.message.references ?? [],
      },
      candidates,
    });
    write(join(folder, 'expected.json'), {
      fields: { shipmentId: { value: expected, scorer: 'exact' } },
      tags: c.tags ?? (expected ? ['link'] : ['null']),
    });
  });
  return LINK_CASES.length;
}

/** A suite generated whole from data: the folder is rewritten on every run. */
function suite(
  key: string,
  cases: Array<{ slug: string; input: unknown; fields: Record<string, unknown>; tags: string[] }>,
) {
  const dir = join(GOLDEN, key);
  rmSync(dir, { recursive: true, force: true });
  cases.forEach((c, i) => {
    const folder = join(dir, `${String(i + 1).padStart(3, '0')}-${c.slug}`);
    mkdirSync(folder, { recursive: true });
    write(join(folder, 'input.json'), c.input);
    write(join(folder, 'expected.json'), { fields: c.fields, tags: c.tags });
  });
  return cases.length;
}

// Drafts (10-testing §4.3): the facts, the language and the ask are scored; invented numbers fail the
// number guard inside callAi().
function chief() {
  const chases = suite(
    'chase.draft',
    CHASE_CASES.map((c) => ({
      slug: c.slug,
      input: {
        recipient: c.recipient,
        shipments: c.shipments,
        chaseNumber: c.chaseNumber,
        channel: c.channel,
        signature: CHASE_SIGNATURE,
      },
      fields: {
        'body#language': { value: c.recipient.language, scorer: 'language', critical: true },
        'body#facts': { value: c.mustContain, scorer: 'contains', critical: true },
        ...(c.channel === 'email'
          ? { 'subject#ref': { value: [c.shipments[0]!.ref], scorer: 'contains' } }
          : { subject: { value: null, scorer: 'exact' } }),
      },
      tags: [c.channel, c.recipient.language, `chase-${c.chaseNumber}`],
    })),
  );
  const briefs = suite(
    'brief.write',
    BRIEF_CASES.map((c) => ({
      slug: c.slug,
      input: {
        ownerSalutation: c.language === 'ar' ? 'السيد خالد' : 'Mr. Khalid',
        language: c.language,
        periodLabel: c.periodLabel,
        metrics: BRIEF_METRICS,
        decisions: c.decisions.map((facts, i) => ({ index: i + 1, facts })),
        highlights: [],
      },
      fields: Object.fromEntries(
        c.mustContain.map((snippet, i) => [
          `decisionTitles.${i}`,
          { value: [snippet], scorer: 'contains', critical: true },
        ]),
      ),
      tags: [c.language],
    })),
  );
  const replies = suite(
    'brief.parse_owner_reply',
    OWNER_REPLY_CASES.map((c) => ({
      slug: c.slug,
      input: {
        message: c.message,
        language: c.language,
        briefDecisions: OWNER_DECISIONS,
        pendingConfirmation: c.pending ? { question: OWNER_PENDING_QUESTION } : null,
      },
      fields: {
        intent: { value: c.intent, scorer: 'exact', critical: true },
        decisionIndex: { value: c.decisionIndex, scorer: 'exact', critical: true },
      },
      tags: [c.intent, c.language],
    })),
  );
  const narratives = suite(
    'report.write_narrative',
    NARRATIVE_CASES.map((c) => ({
      slug: c.slug,
      input: {
        period: { kind: c.kind, label: c.label },
        metrics: c.metrics,
        previousMetrics: c.previousMetrics,
        baseline: c.baseline,
        perCrew: c.perCrew,
        notableItems: c.notableItems,
      },
      fields: {
        'en.headline#language': { value: 'en', scorer: 'language', critical: true },
        'ar.headline#language': { value: 'ar', scorer: 'language', critical: true },
        'ar.paragraphs#language': { value: 'ar', scorer: 'language' },
        'en#figure': { value: [c.mustUse], scorer: 'contains' },
      },
      tags: [c.kind],
    })),
  );
  return { chases, briefs, replies, narratives };
}

const c = classify();
const l = link();
const m = chief();
const share = Math.round((c.arabicOrMixed / c.total) * 1000) / 10;
process.stdout.write(
  `message.classify: ${c.total} cases, ${c.arabicOrMixed} Arabic or mixed (${share}%, at least 15% required)\n` +
    `message.link_shipment: ${l} cases\n` +
    `chase.draft ${m.chases}, brief.write ${m.briefs}, brief.parse_owner_reply ${m.replies}, report.write_narrative ${m.narratives} cases\n`,
);
