import { callAi, embedTexts, type AiRuntime } from '@marsa/ai';
import { selectPassages, shipmentRefIn, validateCitations, RETRIEVE_TOP } from '@marsa/core/knowledge';
import { displayOrganizationName } from '@marsa/core/names';
import type { Rules } from '@marsa/core/rules';
import { knowledgeRepo, shipmentsRepo, usersRepo, writeAudit, type TenantDb } from '@marsa/db';
import { recordTask } from '../shared/live';
import { AiUnavailable } from '../operations-coordinator/process-message';

// A question on /app/ask (02 §3.13): a shipment ref is answered from the shipment itself; otherwise the
// question is rewritten for search (`knowledge.rewrite_query`), the tenant's nearest passages found by
// code (a named customer's own rules first), and `knowledge.answer` answers from those passages only.
// No passage close enough, an ungrounded answer or a citation code did not give: "I couldn't find
// this", logged as a question the documents do not answer.

export interface AskDeps {
  scope: TenantDb;
  ai: AiRuntime;
  rules: Rules;
  now: Date;
  refPrefix: string;
}

export interface Citation {
  n: number;
  chunkId: string;
  title: string;
  excerpt: string;
}

export type AskOutcome = {
  questionId: string;
  kind: 'answer' | 'unknown' | 'shipment';
  answer: string;
  citations: Citation[];
  followUp: string | null;
  shipmentRef: string | null;
};

const CANDIDATES = 24;
const ARABIC = /[؀-ۿ]/;

const FLAG_TEXT: Record<string, string> = {
  requiresCertificateOfOrigin: 'requires a certificate of origin on every shipment',
  requiresLegalisedDocs: 'requires legalised documents',
  alwaysManualQuotes: 'is always quoted by a person, never automatically',
  noAutoReminders: 'gets no automatic payment reminders',
  optedOutWhatsApp: 'asked not to be messaged on WhatsApp',
};

async function escalationContact(deps: AskDeps): Promise<string | null> {
  const id = deps.rules.escalation.operationsUserId ?? deps.rules.escalation.salesUserId;
  return id ? ((await usersRepo.getUser(deps.scope, id))?.name ?? null) : null;
}

function unknownText(language: 'en' | 'ar', contact: string | null): string {
  return language === 'ar'
    ? `لم أجد هذا في مستندات شركتكم.${contact ? ` ${contact} يعرف عادةً.` : ''}`
    : `I couldn't find this in your company's documents.${contact ? ` ${contact} usually knows.` : ''}`;
}

export async function askQuestion(
  deps: AskDeps & { userId: string; userRole: string },
  question: string,
): Promise<AskOutcome> {
  const { scope, now } = deps;
  const language = ARABIC.test(question) ? 'ar' : 'en';
  const ctx = {
    tenantId: scope.tenantId,
    traceId: scope.ctx.traceId,
    crewRoleKey: 'knowledge_officer' as const,
  };
  const record = async (
    out: Omit<AskOutcome, 'questionId'>,
    grounded: boolean,
    aiCallId: string | null,
  ): Promise<AskOutcome> => {
    const questionId = await knowledgeRepo.recordQuestion(scope, {
      userId: deps.userId,
      question,
      answer: out.answer,
      grounded,
      citedChunkIds: out.citations.map((c) => c.chunkId).filter((id) => /^[0-9a-f-]{36}$/.test(id)),
      aiCallId,
      now,
    });
    await recordTask(scope, {
      roleKey: 'knowledge_officer',
      kind: 'knowledge.answer',
      title: question.length > 70 ? `${question.slice(0, 69)}…` : question,
      subjectType: 'knowledge_question',
      subjectId: questionId,
      href: '/app/ask',
      steps: [
        { label: 'Searched your documents', stage: 'read' },
        {
          label: grounded
            ? `Answered from ${out.citations.length === 1 ? '1 source' : `${out.citations.length} sources`}`
            : 'No answer in your documents',
          stage: 'check',
        },
      ],
      summary: grounded ? 'Answered' : 'Not in your documents',
    });
    await writeAudit(scope, {
      action: 'knowledge.answered',
      summary: grounded
        ? `Knowledge Officer answered a question with ${out.citations.length} ${out.citations.length === 1 ? 'source' : 'sources'}`
        : 'Knowledge Officer could not find an answer in the documents',
      subjectType: 'knowledge_question',
      subjectId: questionId,
    });
    return { questionId, ...out };
  };

  // Live shipment data comes from the shipment page, never from documents (02 §3.13 edge case).
  const ref = shipmentRefIn(question, deps.refPrefix);
  if (ref) {
    const shipment = await shipmentsRepo.getShipmentByRef(scope, ref);
    if (shipment)
      return record(
        {
          kind: 'shipment',
          answer:
            language === 'ar'
              ? `حالة ${ref} موجودة في صفحة الشحنة، وتتحدث مع كل بريد ومستند.`
              : `${ref} is live in Marsa: its page shows where it is, its documents and every email.`,
          citations: [],
          followUp: null,
          shipmentRef: ref,
        },
        true,
        null,
      );
  }

  const customers = await knowledgeRepo.knownCustomers(scope, question);
  const recent = (await knowledgeRepo.recentQuestions(scope, deps.userId, 3)).map((q) => q.question);
  const rewritten = await callAi(deps.ai, {
    ctx,
    promptKey: 'knowledge.rewrite_query',
    input: {
      question,
      language,
      recentQuestions: recent,
      // Short labels, not ids: the same question gives the same prompt (and the model copies less).
      knownCustomers: customers.map((c, i) => ({ id: `c${i + 1}`, name: displayOrganizationName(c.name) })),
    },
  });
  if (!rewritten.ok && rewritten.error.retryable) throw new AiUnavailable(rewritten.error.message);
  const searchText = rewritten.ok
    ? [rewritten.data.searchQuery, rewritten.data.searchQueryAr].filter(Boolean).join('\n')
    : question;
  const label = rewritten.ok ? rewritten.data.mentionedCustomerId : null;
  const named = label ? customers[Number(label.slice(1)) - 1] : undefined;
  const mentioned = named ? [named.id] : [];
  const embedded = await embedTexts(deps.ai, { ctx, texts: [searchText], taskType: 'query' });
  if (!embedded.ok) {
    if (embedded.error.retryable) throw new AiUnavailable(embedded.error.message);
    return record(
      {
        kind: 'unknown',
        answer: unknownText(language, await escalationContact(deps)),
        citations: [],
        followUp: null,
        shipmentRef: null,
      },
      false,
      null,
    );
  }
  const hits = await knowledgeRepo.searchChunks(scope, {
    embedding: embedded.vectors[0]!,
    limit: CANDIDATES,
  });
  const { passages, known } = selectPassages(hits, mentioned);
  const contact = await escalationContact(deps);
  if (!known)
    return record(
      {
        kind: 'unknown',
        answer: unknownText(language, contact),
        citations: [],
        followUp: null,
        shipmentRef: null,
      },
      false,
      null,
    );

  // The named customer's own record beside its documents (a flag is a fact, as a document is).
  const facts = (await knowledgeRepo.customerFacts(scope, mentioned)).flatMap((c) => {
    const lines = Object.entries(c.flags ?? {})
      .filter(([k, v]) => v === true && FLAG_TEXT[k])
      .map(([k]) => `${displayOrganizationName(c.name)} ${FLAG_TEXT[k]}.`);
    if (c.paymentTermsDays)
      lines.push(`${displayOrganizationName(c.name)} pays at ${c.paymentTermsDays} days.`);
    return lines.length
      ? [
          {
            chunkId: `customer-${c.id}`,
            sourceTitle: `${displayOrganizationName(c.name)} (customer record)`,
            text: lines.join(' '),
          },
        ]
      : [];
  });
  // Passages go to the model as p1…p8 (the same passages give the same prompt); citations come back to
  // their chunk (or the customer record) here.
  const passed = [
    ...passages
      .slice(0, RETRIEVE_TOP - facts.length)
      .map((p) => ({ ref: p.id, sourceTitle: p.title, text: p.content })),
    ...facts.map((f) => ({ ref: f.chunkId, sourceTitle: f.sourceTitle, text: f.text })),
  ].map((p, i) => ({ ...p, chunkId: `p${i + 1}` }));
  const chunks = passed.map(({ chunkId, sourceTitle, text }) => ({ chunkId, sourceTitle, text }));
  const answered = await callAi(deps.ai, {
    ctx,
    promptKey: 'knowledge.answer',
    input: { question, language, chunks, userRole: deps.userRole, escalationContact: contact },
  });
  if (!answered.ok && answered.error.retryable) throw new AiUnavailable(answered.error.message);
  const verdict = answered.ok
    ? validateCitations(
        answered.data,
        chunks.map((c) => c.chunkId),
      )
    : null;
  if (!answered.ok || !verdict || !verdict.ok)
    return record(
      {
        kind: 'unknown',
        answer: unknownText(language, contact),
        citations: [],
        followUp: null,
        shipmentRef: null,
      },
      false,
      answered.ok ? answered.aiCallId : null,
    );
  const citations = verdict.citations.map((label, i) => {
    const c = passed.find((x) => x.chunkId === label)!;
    return { n: i + 1, chunkId: c.ref, title: c.sourceTitle, excerpt: c.text.slice(0, 600) };
  });
  return record(
    {
      kind: 'answer',
      answer: answered.data.answer,
      citations,
      followUp: answered.data.followUpQuestion,
      shipmentRef: null,
    },
    true,
    answered.aiCallId,
  );
}
