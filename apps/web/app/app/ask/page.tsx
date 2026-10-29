import { isRoleInPackage } from '@marsa/core/crew';
import { shipmentRefIn } from '@marsa/core/knowledge';
import { agoLabel, clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { localDateString } from '@marsa/core/time';
import { knowledgeRepo, tenantsRepo } from '@marsa/db';
import { Badge, Button, EmptyState } from '@marsa/ui';
import { BookOpen, MessageCircleQuestion } from 'lucide-react';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { AskBox, Helpful, NewQuestion, SourceRow } from './forms';

export const metadata: Metadata = { title: 'Ask' };

// Ask (02 §3.13, design/screens/Ask): the person's questions and the Knowledge Officer's answers, each
// with its numbered sources and "Was this helpful?", the question box with suggestions drawn from the
// company's own sources, and beside it the sources, recent questions and, for managers, the questions
// the documents could not answer. One copy for both widths (the box is a form); no phone design, so
// the phone stacks it.

/** The kind beside a source, as the design words it. */
const KIND: Record<string, string> = {
  sop: 'SOP',
  customer_rule: 'Customer rule',
  faq: 'FAQ',
  email_thread: 'Email',
  other: 'Document',
};

/** Sources listed beside the conversation before "All N sources". */
const SOURCES_SHOWN = 5;

export default async function AskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const prefill = ((await searchParams).q ?? '').slice(0, 1000);
  const { scope, user } = await requireAppUser('/app/ask');
  const [tenant, history, sources, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    knowledgeRepo.recentQuestions(scope, user.id, 10),
    knowledgeRepo.listSources(scope),
    businessNow(scope),
  ]);
  const tz = tenant.timezone;
  const manager = user.role === 'owner' || user.role === 'manager';
  const gaps = manager ? await knowledgeRepo.unansweredQuestions(scope, 10) : [];
  const cited = await knowledgeRepo.chunksByIds(
    scope,
    history.flatMap((q) => q.citedChunkIds),
  );
  const ready = sources.filter((s) => s.source.status === 'ready');
  // Two procedures and two customer rules from the company's own sources.
  const possessive = (name: string) => (name.endsWith('s') ? `${name}'` : `${name}'s`);
  const suggestions = [
    ...ready
      .filter((r) => r.source.kind !== 'customer_rule')
      .slice(0, 2)
      .map(
        ({ source }) =>
          `What is our procedure for ${source.title.charAt(0).toLowerCase()}${source.title.slice(1)}?`,
      ),
    ...ready
      .filter((r) => r.source.kind === 'customer_rule' && r.organizationName)
      .slice(0, 2)
      .map(
        ({ organizationName }) => `What are ${possessive(displayOrganizationName(organizationName!))} rules?`,
      ),
  ];
  const enabled = isRoleInPackage('knowledge_officer', tenant.package);
  const conversation = [...history].reverse();
  const today = localDateString(now, tz);
  const when = (at: Date) =>
    localDateString(at, tz) === today ? clockTime(at, tz) : `${shortDate(at, tz)} · ${clockTime(at, tz)}`;
  const procedures = ready.filter((r) => r.source.kind === 'sop').length;
  const customerRules = ready.filter((r) => r.source.kind === 'customer_rule').length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  const thread =
    conversation.length === 0 ? (
      <EmptyState
        icon={<MessageCircleQuestion size={18} strokeWidth={1.8} aria-hidden />}
        title="Ask the Knowledge Officer"
      >
        {ready.length
          ? `Answers come from your ${ready.length} procedures and customer rules, with their sources. If the documents do not say, it says so.`
          : 'Add your procedures and customer rules in Settings › Knowledge: answers come only from them.'}
      </EmptyState>
    ) : (
      <ol aria-label="Your questions" className="ask-thread">
        {conversation.map((q) => {
          const ref = shipmentRefIn(q.question, tenant.refPrefix);
          const paragraphs = q.answer.split(/\n\s*\n/).filter((p) => p.trim());
          return (
            <li key={q.id} id={`q-${q.id}`} className="ask-turn">
              <div className="ask-q">
                <span className="meta">
                  You · <span className="num">{when(q.createdAt)}</span>
                </span>
                <p dir="auto">{q.question}</p>
              </div>
              <article className="ask-a" aria-label={`Answer to: ${q.question}`}>
                <span className="ico" aria-hidden="true">
                  <BookOpen size={14} strokeWidth={1.8} />
                </span>
                <div className="ask-a-body">
                  <span className="meta">
                    Knowledge Officer · <span className="num">{when(q.createdAt)}</span>
                  </span>
                  {q.grounded ? null : (
                    <span>
                      <Badge tone="warn">Not in your documents</Badge>
                    </span>
                  )}
                  <div className="ask-text" dir="auto">
                    {paragraphs.map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </div>
                  {q.citedChunkIds.length ? (
                    <div className="panel ask-srcs" role="group" aria-label="Sources">
                      {q.citedChunkIds.map((id, i) => {
                        const c = cited.find((x) => x.id === id);
                        return (
                          <SourceRow
                            key={id}
                            n={i + 1}
                            title={c?.title ?? 'Source removed'}
                            kind={c ? (KIND[c.kind] ?? null) : null}
                            excerpt={c ? c.content.slice(0, 900) : null}
                          />
                        );
                      })}
                    </div>
                  ) : null}
                  {ref && q.grounded && q.citedChunkIds.length === 0 ? (
                    <span>
                      <Button href={`/app/shipments/${ref}`} variant="secondary" size="sm">
                        Open {ref}
                      </Button>
                    </span>
                  ) : null}
                  <div className="ask-foot">
                    <Helpful questionId={q.id} value={q.helpful} />
                    <span className="meta">Answers come only from your documents. Not legal advice.</span>
                  </div>
                </div>
              </article>
            </li>
          );
        })}
      </ol>
    );

  const aside = (
    <aside className="ask-side" aria-label="Sources and questions">
      <section className="ask-sec" aria-labelledby="ask-sources">
        <div className="ask-sec-head">
          <h2 className="h2" id="ask-sources">
            Sources
          </h2>
          {manager ? (
            <a href="/app/settings/knowledge" className="lnk">
              Manage
            </a>
          ) : null}
        </div>
        <span className="meta">
          {plural(procedures, 'procedure', 'procedures')} ·{' '}
          {plural(customerRules, 'customer rule', 'customer rules')}
        </span>
        {ready.length ? (
          <div className="ask-list">
            {ready.slice(0, SOURCES_SHOWN).map(({ source }) => (
              <div key={source.id} className="ask-srow">
                <span>{source.title}</span>
                <span className="meta">{KIND[source.kind] ?? source.kind}</span>
              </div>
            ))}
            <a href="/app/settings/knowledge" className="lnk ask-all">
              {ready.length > SOURCES_SHOWN ? `All ${ready.length} sources` : 'See the sources'}
            </a>
          </div>
        ) : null}
      </section>
      {conversation.length ? (
        <section className="ask-sec" aria-labelledby="ask-recent">
          <h2 className="h2" id="ask-recent">
            Recent questions
          </h2>
          <div className="ask-list">
            {history.slice(0, 5).map((q) => (
              <a key={q.id} href={`#q-${q.id}`} className="ask-srow" dir="auto">
                <span>{q.question}</span>
              </a>
            ))}
          </div>
        </section>
      ) : null}
      {manager ? (
        <section className="ask-sec" aria-labelledby="ask-gaps">
          <h2 className="h2" id="ask-gaps">
            Couldn&apos;t answer
          </h2>
          <p className="ask-note">
            When the documents don&apos;t cover a question, the crew says so and lists it here for your
            managers.
          </p>
          {gaps.length === 0 ? (
            <span className="meta">Every question so far found its answer.</span>
          ) : (
            <ul className="ask-list">
              {gaps.map((g) => (
                <li key={g.id} className="ask-srow ask-gap">
                  <span dir="auto">{g.question}</span>
                  <span className="meta">
                    {g.askedBy ?? 'Someone'}, {agoLabel(g.createdAt, now)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <a href="/app/settings/knowledge" className="lnk">
            Add a source in Settings › Knowledge
          </a>
        </section>
      ) : null}
    </aside>
  );

  const content = (
    <div className="ask">
      <header className="ask-head">
        <div className="ask-title">
          <span className="ico" aria-hidden="true">
            <BookOpen size={16} strokeWidth={1.8} />
          </span>
          <div className="stack" style={{ gap: 1 }}>
            <h1 className="h1 sm">Ask</h1>
            <span className="meta">
              Knowledge Officer answers from your company&apos;s procedures and customer rules, with sources.
            </span>
          </div>
        </div>
        {enabled ? <NewQuestion /> : null}
      </header>
      {enabled ? (
        <div className="ask-cols">
          <section className="ask-conv" aria-label="Conversation">
            <div className="ask-thread-wrap">{thread}</div>
            <div className="ask-compose">
              <AskBox initial={prefill} suggestions={conversation.length ? [] : suggestions} />
            </div>
          </section>
          {aside}
        </div>
      ) : (
        <div className="ask-off">
          <EmptyState title="The Knowledge Officer is part of the Full package">
            Ask your Marsa contact to add it: it answers the team&rsquo;s process questions from your
            documents.
          </EmptyState>
        </div>
      )}
    </div>
  );

  return (
    <AppScreen
      active="ask"
      mainClassName="flush"
      shared={content}
      mobile={{ title: 'Ask', back: { href: '/app/more', label: 'More' } }}
    />
  );
}
