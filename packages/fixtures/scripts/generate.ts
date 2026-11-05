import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rateRequestFacts, SUPPLIER_TYPE_LABEL, type RequestCargo } from '@marsa/core/freight';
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
import {
  CONCIERGE_CASES,
  CONCIERGE_CUSTOMER,
  CONCIERGE_FAQ,
  CONCIERGE_SHIPMENTS,
  CONCIERGE_SHIPMENTS_AR,
  FOLLOWUP_CASES,
  OUTCOME_CASES,
  OUTCOME_QUOTE,
  SALES_SIGNATURE,
} from '../src/golden/sales';
import {
  ANSWER_CASES,
  COVER_CASES,
  COVER_SIGNATURE,
  FINANCE_SIGNATURE,
  KNOWN_CUSTOMERS,
  REMINDER_CASES,
  PAYMENT_CUSTOMER,
  PAYMENT_OPEN_INVOICES,
  PAYMENT_REPLY_CASES,
  PAYMENT_TODAY,
  REWRITE_CASES,
  RULE_CASES,
} from '../src/golden/back-office';
import { locationBatches, MAPPING_CASES } from '../src/golden/tender';
import {
  QUESTION_CASES,
  QUOTE_MESSAGE_DATE,
  QUOTE_REPLY_CASES,
  QUOTE_REQUEST_CASES,
  RATE_REPLY_CASES,
  RATE_REPLY_LANE,
  RATE_REQUEST_CASES,
} from '../src/golden/quotes';
import { caseAttachmentsText, RATE_MEMORY_CASES } from '../src/rate-memory/cases';

// `pnpm fixtures:generate`: writes the generated golden cases (10-testing §4.1) from the data in
// src/golden. Deterministic: the same data always writes the same files. The regex references in each
// message.classify input come from the production extractor, exactly as the Operations Coordinator
// passes them. Hand-made cases (message.classify 001–013) are kept; their expectations are aligned
// with 10-testing §4.3 (classification is not a critical field: 95%, references are: 98%).

const GOLDEN = new URL('../golden/', import.meta.url).pathname;
const FIRST_GENERATED = 14;

// As the Procurement Officer words a request (request-rates.ts), in the supplier's language: the lane's
// mode, and the cargo facts of a job with nothing more than its mode (the cargo line carries the rest).
const LANE_MODE: Record<string, string> = {
  air: 'air freight',
  sea_fcl: 'sea freight, FCL',
  sea_lcl: 'sea freight, LCL',
  road: 'road freight',
};
const LANE_MODE_AR: Record<string, string> = {
  air: 'شحن جوي',
  sea_fcl: 'شحن بحري، حاويات كاملة (FCL)',
  sea_lcl: 'شحن بحري، شحنة جزئية (LCL)',
  road: 'نقل بري',
};
const requestCargo = (mode: string): RequestCargo => ({
  mode,
  scope: 'port to door',
  incoterm: null,
  commodity: null,
  pieces: null,
  packageType: null,
  grossWeightKg: null,
  volumeCbm: null,
  dimensions: [],
  containers: [],
  dg: null,
  temperatureControlled: false,
  readyDay: null,
});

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

// Pricing and Procurement (10-testing §4.1, §4.3): quote requests' critical fields exact (origin and
// destination, pieces, dimensions, weight, ready date, hazardous); drafts by facts and language.
const QUOTE_SIGNATURE = 'Faisal Rahman\nOperations Manager, Kanzara Cargo Services';
const PROCUREMENT_SIGNATURE = 'Reema Haddad\nProcurement, Kanzara Cargo Services';
function quotes() {
  const requests = suite(
    'quote.extract_request',
    QUOTE_REQUEST_CASES.map((c) => {
      const e = c.expect;
      const fields: Record<string, unknown> = {
        isQuoteRequest: { value: e.isQuoteRequest, scorer: 'exact', critical: true },
      };
      if (e.isQuoteRequest) {
        fields['mode.value'] = { value: e.mode, scorer: 'exact', critical: true };
        fields['origin.value'] =
          e.origin === null
            ? { value: null, scorer: 'exact', critical: true }
            : { value: e.origin, scorer: 'fuzzyText', critical: true };
        fields['destination.value'] = { value: e.destination, scorer: 'fuzzyText', critical: true };
        if (e.pieces !== undefined)
          fields['pieces.value'] = { value: e.pieces, scorer: 'exact', critical: true };
        if (e.grossWeight !== undefined)
          fields['grossWeight.value'] = { value: e.grossWeight, scorer: 'numeric', critical: true };
        if (e.grossWeightUnit)
          fields['grossWeightUnit.value'] = { value: e.grossWeightUnit, scorer: 'exact' };
        if (e.perPiece !== undefined)
          fields.grossWeightIsPerPiece = { value: e.perPiece, scorer: 'exact', critical: true };
        if (e.dims) {
          fields['dimensions.*.l.value'] = {
            value: e.dims.map((d) => d[0]),
            scorer: 'exact',
            critical: true,
          };
          fields['dimensions.*.w.value'] = {
            value: e.dims.map((d) => d[1]),
            scorer: 'exact',
            critical: true,
          };
          fields['dimensions.*.h.value'] = {
            value: e.dims.map((d) => d[2]),
            scorer: 'exact',
            critical: true,
          };
          fields['dimensions.*.qty.value'] = {
            value: e.dims.map((d) => d[3]),
            scorer: 'exact',
            critical: true,
          };
          // A unit the customer did not write stays null (code assumes cm, 03 §5.1).
          const written = /\d\s*(cm|m|in|inch|سم)\b|\d\s*(cm|m|in|سم)(\s|$|[,.،])/i.test(c.body);
          fields['dimensions.*.unit.value'] = {
            value: e.dims.map((d) => (written ? d[4] : null)),
            scorer: 'exact',
          };
        }
        if (e.containers) {
          fields['containers.*.count.value'] = {
            value: e.containers.map((k) => k[1]),
            scorer: 'exact',
            critical: true,
          };
          if (e.containers.every((k) => k[0] !== null))
            fields['containers.*.type.value'] = { value: e.containers.map((k) => k[0]), scorer: 'setMatch' };
        }
        if (e.volumeCbm !== undefined) fields['volumeCbm.value'] = { value: e.volumeCbm, scorer: 'numeric' };
        if (e.readyDate !== undefined)
          fields['readyDate.value'] = { value: e.readyDate, scorer: 'exact', critical: true };
        if (e.hazardous)
          fields['isHazardous.value'] = { value: e.hazardous, scorer: 'exact', critical: true };
        if (e.unNumber) fields['unNumber.value'] = { value: e.unNumber, scorer: 'normalizedId' };
        if (e.temperature) fields['temperatureControlled.value'] = { value: e.temperature, scorer: 'exact' };
        if (e.incoterm) fields['incoterm.value'] = { value: e.incoterm, scorer: 'normalizedId' };
        if (e.language) fields.language = { value: e.language, scorer: 'exact' };
      }
      return {
        slug: c.slug,
        input: {
          channel: c.channel,
          from: { address: c.from[0], name: c.from[1] },
          subject: c.subject,
          bodyText: c.body,
          attachmentsText: null,
          messageDate: QUOTE_MESSAGE_DATE,
          customer: null,
        },
        fields,
        tags: [
          c.channel,
          e.isQuoteRequest ? e.mode : 'not_a_request',
          ...(e.isQuoteRequest && e.language === 'ar' ? ['ar'] : []),
        ],
      };
    }),
  );
  const replies = suite(
    'quote.draft_reply',
    QUOTE_REPLY_CASES.map((c) => ({
      slug: c.slug,
      input: {
        language: c.language,
        channel: c.channel,
        customer: c.customer,
        request: c.request,
        options: c.options.map((o) => ({ ...o, keyInclusions: [], keyExclusions: [] })),
        validUntil: c.validUntil,
        assumptions: ['Rates subject to space and final dimensions'],
        missingInfo: [],
        styleRules: c.styleRules ?? [],
        tone: 'formal',
        originalSubject: c.channel === 'email' ? 'Rate request' : null,
        originalMessageExcerpt: c.request,
        signature: QUOTE_SIGNATURE,
      },
      fields: {
        'body#language': { value: c.language, scorer: 'language', critical: true },
        'body#prices': { value: c.mustContain, scorer: 'contains', critical: true },
        ...(c.channel === 'whatsapp' ? { subject: { value: null, scorer: 'exact' } } : {}),
      },
      tags: [c.channel, c.language],
    })),
  );
  const questions = suite(
    'quote.draft_question',
    QUESTION_CASES.map((c) => ({
      slug: c.slug,
      input: {
        language: c.language,
        customer: c.customer,
        missingInfo: c.missingInfo,
        requestSummary: c.requestSummary,
        originalSubject: c.subject,
        originalMessageExcerpt: c.excerpt,
        signature: QUOTE_SIGNATURE,
        channel: c.channel,
      },
      fields: {
        'body#language': { value: c.language, scorer: 'language', critical: true },
        ...(c.mustContain.length
          ? { 'body#asks': { value: c.mustContain, scorer: 'contains', critical: true } }
          : {}),
      },
      tags: [c.channel, c.language],
    })),
  );
  const rateRequests = suite(
    'rates.draft_request',
    RATE_REQUEST_CASES.map((c) => ({
      slug: c.slug,
      input: {
        partner: { ...c.partner, type: SUPPLIER_TYPE_LABEL[c.supplierType] },
        lane: { ...c.lane, mode: (c.partner.language === 'ar' ? LANE_MODE_AR : LANE_MODE)[c.mode] },
        cargo: c.cargo,
        service: c.service,
        ...rateRequestFacts(requestCargo(c.mode), c.leg, c.partner.language),
        deadline: c.deadline,
        requestRef: c.requestRef,
        signature: PROCUREMENT_SIGNATURE,
        styleSample: null,
      },
      fields: {
        'subject#ref': { value: [c.requestRef], scorer: 'contains', critical: true },
        'body#deadline': { value: c.mustContain, scorer: 'contains', critical: true },
        'body#language': { value: c.partner.language, scorer: 'language', critical: true },
      },
      tags: [c.partner.language],
    })),
  );
  const rateReplies = suite(
    'rates.parse_reply',
    RATE_REPLY_CASES.map((c) => {
      const e = c.expect;
      const fields: Record<string, unknown> = {
        quoted: { value: e.quoted, scorer: 'exact', critical: true },
      };
      if (e.total !== undefined)
        fields['total.value'] = { value: e.total, scorer: 'numeric', critical: true };
      if (e.currency !== undefined)
        fields['currency.value'] = { value: e.currency, scorer: 'normalizedId', critical: true };
      if (e.transitDays !== undefined)
        fields['transitDays.value'] = { value: e.transitDays, scorer: 'exact' };
      if (e.validUntil !== undefined) fields['validUntil.value'] = { value: e.validUntil, scorer: 'exact' };
      if (e.outOfOffice !== undefined)
        fields.isOutOfOffice = { value: e.outOfOffice, scorer: 'exact', critical: true };
      return {
        slug: c.slug,
        input: {
          originalRequest: { ref: c.ref, lane: RATE_REPLY_LANE, cargo: '1 × 40HC, foodstuff, 18,000 kg' },
          channel: 'email',
          reply: { from: c.from, subject: c.subject, bodyText: c.body },
          attachmentsText: c.attachmentsText ?? null,
          hasImage: false,
        },
        fields,
        tags: [e.quoted ? 'quoted' : 'not_quoted'],
      };
    }),
  );
  return { requests, replies, questions, rateRequests, rateReplies };
}

// The Sales Coordinator and the Customer Service Officer (10-testing §4.3): drafts by facts and language,
// outcomes and intents by exact label, handovers exactly.
function sales() {
  const followups = suite(
    'followup.draft',
    FOLLOWUP_CASES.map((c) => ({
      slug: c.slug,
      input: {
        kind: c.kind,
        channel: c.channel,
        customer: c.customer,
        followupNumber: c.followupNumber,
        quote: c.quote,
        history: c.history,
        signature: SALES_SIGNATURE,
      },
      fields: {
        'body#language': { value: c.customer.language, scorer: 'language', critical: true },
        ...(c.mustContain.length
          ? { 'body#facts': { value: c.mustContain, scorer: 'contains', critical: true } }
          : {}),
        ...(c.channel === 'whatsapp' ? { subject: { value: null, scorer: 'exact' } } : {}),
      },
      tags: [c.kind, c.channel, c.customer.language],
    })),
  );
  const letter = (x: 'A' | 'B' | null) =>
    x === null ? null : OUTCOME_QUOTE.options.find((o) => o.label.startsWith(`Option ${x}`))!.label;
  const outcomes = suite(
    'quote.classify_outcome',
    OUTCOME_CASES.map((c) => ({
      slug: c.slug,
      input: {
        quote: OUTCOME_QUOTE,
        reply: { from: 'hassan@almajidtrading.ae', bodyText: c.reply },
        language: c.language,
      },
      fields: {
        outcome: { value: c.outcome, scorer: 'exact', critical: true },
        chosenOptionLabel: { value: letter(c.chosen), scorer: 'exact', critical: true },
        ...(c.outcome === 'lost' ? { lostReason: { value: c.lostReason, scorer: 'exact' } } : {}),
      },
      tags: [c.outcome, c.language],
    })),
  );
  const concierge = suite(
    'concierge.reply',
    CONCIERGE_CASES.map((c) => ({
      slug: c.slug,
      input: {
        customer: c.verified
          ? { ...CONCIERGE_CUSTOMER, language: c.language, verified: true }
          : { name: null, contactName: null, language: c.language, verified: false },
        message: c.message,
        recentConversation: c.recent ?? [],
        customerShipments: c.verified
          ? c.language === 'ar'
            ? CONCIERGE_SHIPMENTS_AR
            : CONCIERGE_SHIPMENTS
          : [],
        faq: CONCIERGE_FAQ,
        instantPriceLanes: [],
        outsideOfficeHours: c.outsideOfficeHours ?? false,
        handoverContact: 'Sara Ahmed',
      },
      fields: {
        intent: { value: c.intent, scorer: 'exact', critical: true },
        needsHandover: { value: c.handover, scorer: 'exact', critical: true },
        'reply#language': { value: c.replyLanguage, scorer: 'language', critical: true },
        ...(c.mustContain.length
          ? { 'reply#facts': { value: c.mustContain, scorer: 'contains', critical: true } }
          : {}),
      },
      tags: [c.intent, c.verified ? 'verified' : 'unknown', c.replyLanguage],
    })),
  );
  return { followups, outcomes, concierge };
}

// The Full package's text prompts (10-testing §4.1): drafts by facts and language, knowledge answers by
// grounding and citation (8 unanswerable), rule proposals by the decision.
function backOffice() {
  const reminders = suite(
    'reminder.draft',
    REMINDER_CASES.map((c) => ({
      slug: c.slug,
      input: {
        customer: { name: c.customer },
        contact: { name: c.contact },
        language: c.language,
        level: c.level,
        invoices: c.invoices.map((i) => ({ ...i, currency: i.balance.slice(0, 3) })),
        totalOverdue: c.totalOverdue,
        statementAttached: c.statementAttached,
        staffSignature: FINANCE_SIGNATURE,
      },
      fields: {
        'body#language': { value: c.language, scorer: 'language', critical: true },
        'body#facts': { value: c.invoices.map((i) => i.number), scorer: 'contains', critical: true },
      },
      tags: [`level-${c.level}`, c.language],
    })),
  );
  const payments = suite(
    'payment.read_reply',
    PAYMENT_REPLY_CASES.map((c) => ({
      slug: c.slug,
      input: {
        customer: { name: PAYMENT_CUSTOMER },
        today: PAYMENT_TODAY,
        openInvoices: PAYMENT_OPEN_INVOICES,
        reply: { subject: c.subject, bodyText: c.body },
      },
      fields: {
        intent: { value: c.intent, scorer: 'exact', critical: true },
        invoiceNumbers: { value: c.invoiceNumbers, scorer: 'setMatch', critical: true },
        promisedDate: { value: c.promisedDate, scorer: 'exact', critical: true },
      },
      tags: [c.intent, /[\u0600-\u06ff]/.test(c.body) ? 'ar' : 'en'],
    })),
  );
  const covers = suite(
    'tender.draft_cover',
    COVER_CASES.map((c) => ({
      slug: c.slug,
      input: { ...c, signature: COVER_SIGNATURE },
      fields: {
        'body#language': { value: c.customer.language, scorer: 'language', critical: true },
        'body#facts': { value: [String(c.tender.pricedCount)], scorer: 'contains', critical: true },
      },
      tags: [c.tender.gapCount ? 'gaps' : 'no_gaps', c.customer.language],
    })),
  );
  const rewrites = suite(
    'knowledge.rewrite_query',
    REWRITE_CASES.map((c) => ({
      slug: c.slug,
      input: {
        question: c.question,
        language: c.language,
        recentQuestions: c.recent,
        knownCustomers: KNOWN_CUSTOMERS,
      },
      fields: {
        mentionedCustomerId: { value: c.customerId, scorer: 'exact', critical: true },
        'searchQuery#facts': { value: [c.mustContain], scorer: 'contains' },
      },
      tags: [c.language, c.customerId ? 'customer' : 'general'],
    })),
  );
  const answers = suite(
    'knowledge.answer',
    ANSWER_CASES.map((c) => ({
      slug: c.slug,
      input: {
        question: c.question,
        language: c.language,
        chunks: c.chunks,
        userRole: 'staff',
        escalationContact: 'Faisal Rahman',
      },
      fields: {
        grounded: { value: c.grounded, scorer: 'exact', critical: true },
        citations: { value: c.expectedCitations, scorer: 'overlap' },
        'answer#language': { value: c.language, scorer: 'language', critical: true },
        ...(c.mustContain.length ? { 'answer#facts': { value: c.mustContain, scorer: 'contains' } } : {}),
      },
      tags: [c.grounded ? 'answerable' : 'unanswerable', c.language],
    })),
  );
  const rules = suite(
    'memory.propose_rule',
    RULE_CASES.map((c) => ({
      slug: c.slug,
      input: {
        crewRoleKey: c.crewRoleKey,
        promptKey: c.promptKey,
        customerName: c.customerName,
        corrections: c.corrections,
      },
      fields: {
        propose: { value: c.propose, scorer: 'exact', critical: true },
        ...(c.mustContain ? { 'instruction#facts': { value: [c.mustContain], scorer: 'contains' } } : {}),
      },
      tags: [c.propose ? 'propose' : 'no_rule'],
    })),
  );
  return { reminders, payments, covers, rewrites, answers, rules };
}

// The Tender Analyst (10-testing §4.3): mapping exact on every scored column, locations at 95% per batch.
function tender() {
  const mappings = suite(
    'tender.map_columns',
    MAPPING_CASES.map((c) => ({
      slug: c.slug,
      input: { sheets: c.sheets, customerName: c.customerName },
      fields: {
        sheet: { value: c.expected.sheet, scorer: 'exact', critical: true },
        headerRow: { value: c.expected.headerRow, scorer: 'exact', critical: true },
        'outputColumns.price': { value: c.expected.price, scorer: 'exact', critical: true },
        ...Object.fromEntries(
          c.expected.fields.flatMap((field, i) =>
            field === null ? [] : [[`columns.${i}.field`, { value: field, scorer: 'exact', critical: true }]],
          ),
        ),
      },
      tags: [c.sheets.length > 1 ? 'multi_sheet' : 'one_sheet'],
    })),
  );
  const batches = locationBatches();
  suite(
    'tender.normalize_locations',
    batches.map((batch, b) => ({
      slug: `batch-${b + 1}`,
      input: { items: batch.map(({ expected: _e, ...item }) => item) },
      fields: {
        items: {
          value: Object.fromEntries(batch.map((i) => [i.id, i.expected])),
          scorer: 'mapping',
          critical: true,
        },
      },
      tags: [`${batch.length}_locations`],
    })),
  );
  return { mappings, locations: batches.reduce((n, b) => n + b.length, 0) };
}

// rates.extract_observations (M14): every price of each fixture email, scored as sets per field; whether
// the email has prices at all is critical (a "we will revert" must give nothing).
function rateMemory() {
  return suite(
    'rates.extract_observations',
    RATE_MEMORY_CASES.map((c) => {
      const prices = c.expected.map((o) => o.price);
      const fields: Record<string, unknown> = {
        hasPrices: { value: c.expected.length > 0, scorer: 'exact', critical: true },
        'observations.*.price': { value: prices, scorer: 'setMatch', critical: true },
      };
      if (c.expected.length > 0) {
        fields['observations.*.currency'] = {
          value: [...new Set(c.expected.map((o) => o.currency))],
          scorer: 'setMatch',
          critical: true,
        };
        fields['observations.*.kind'] = {
          value: [...new Set(c.expected.map((o) => o.kind))],
          scorer: 'setMatch',
          critical: true,
        };
        fields['observations.*.mode'] = {
          value: [...new Set(c.expected.map((o) => o.mode))],
          scorer: 'setMatch',
        };
        const validTo = [...new Set(c.expected.map((o) => o.validTo ?? null).filter(Boolean))];
        if (validTo.length) fields['observations.*.validTo'] = { value: validTo, scorer: 'setMatch' };
      }
      return {
        slug: c.slug,
        input: {
          direction: c.direction,
          counterpart: c.counterpart,
          from: { address: c.from.address, name: c.from.name },
          subject: c.subject,
          bodyText: c.body,
          attachmentsText: caseAttachmentsText(c),
          messageDate: c.date.slice(0, 10),
        },
        fields,
        tags: c.tags,
      };
    }),
  );
}

const c = classify();
const l = link();
const m = chief();
const q = quotes();
const sl = sales();
const bo = backOffice();
const td = tender();
const rm = rateMemory();
const share = Math.round((c.arabicOrMixed / c.total) * 1000) / 10;
process.stdout.write(
  `message.classify: ${c.total} cases, ${c.arabicOrMixed} Arabic or mixed (${share}%, at least 15% required)\n` +
    `message.link_shipment: ${l} cases\n` +
    `chase.draft ${m.chases}, brief.write ${m.briefs}, brief.parse_owner_reply ${m.replies}, report.write_narrative ${m.narratives} cases\n` +
    `quote.extract_request ${q.requests}, quote.draft_reply ${q.replies}, quote.draft_question ${q.questions}, rates.draft_request ${q.rateRequests}, rates.parse_reply ${q.rateReplies} cases\n` +
    `followup.draft ${sl.followups}, quote.classify_outcome ${sl.outcomes}, concierge.reply ${sl.concierge} cases\n` +
    `reminder.draft ${bo.reminders}, payment.read_reply ${bo.payments}, tender.draft_cover ${bo.covers}, knowledge.rewrite_query ${bo.rewrites}, knowledge.answer ${bo.answers}, memory.propose_rule ${bo.rules} cases\n` +
    `tender.map_columns ${td.mappings} files, tender.normalize_locations ${td.locations} locations\n` +
    `rates.extract_observations ${rm} cases\n`,
);
