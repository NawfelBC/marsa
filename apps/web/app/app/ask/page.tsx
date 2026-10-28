import { isRoleInPackage } from '@marsa/core/crew';
import { shipmentRefIn } from '@marsa/core/knowledge';
import { agoLabel } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { knowledgeRepo, tenantsRepo } from '@marsa/db';
import { Button, Card, CardHeader, Chip, EmptyState, MobileSection, PageHead, Stack } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { AskBox, CitationChip, Helpful } from './forms';

export const metadata: Metadata = { title: 'Ask' };

// Ask (02 §3.13 UI, not in the mockups; built in the kit): a question box, the conversation with
// numbered source chips that open the passage, "Was this helpful?", suggestions drawn from the
// company's own sources, and for managers the questions the documents could not answer.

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

  const thread =
    conversation.length === 0 ? (
      <EmptyState title="Ask the Knowledge Officer">
        {ready.length
          ? `Answers come from your ${ready.length} procedures and customer rules, with the source of every sentence. If the documents do not say, it says so.`
          : 'Add your procedures and customer rules in Settings › Knowledge: answers come only from them.'}
      </EmptyState>
    ) : (
      <ol
        aria-label="Your questions"
        className="m-stack"
        style={{ gap: 16, margin: 0, padding: 0, listStyle: 'none' }}
      >
        {conversation.map((q) => {
          const ref = shipmentRefIn(q.question, tenant.refPrefix);
          return (
            <li key={q.id} className="m-stack" style={{ gap: 8 }}>
              <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
                <span className="m-meta">{agoLabel(q.createdAt, now)}</span>
                <span
                  className="m-card"
                  style={{ padding: '10px 14px', maxWidth: '80%', background: 'var(--surface-2)' }}
                  dir="auto"
                >
                  {q.question}
                </span>
              </div>
              <Card as="article" aria-label={`Answer to: ${q.question}`}>
                <Stack gap={10}>
                  {q.grounded ? null : <Chip tone="warn">Not in your documents</Chip>}
                  <p style={{ margin: 0, whiteSpace: 'pre-line' }} dir="auto">
                    {q.answer}
                  </p>
                  {q.citedChunkIds.length ? (
                    <div className="m-cluster" style={{ gap: 6, flexWrap: 'wrap' }} aria-label="Sources">
                      {q.citedChunkIds.map((id, i) => {
                        const c = cited.find((x) => x.id === id);
                        return (
                          <CitationChip
                            key={id}
                            n={i + 1}
                            title={c?.title ?? 'Source removed'}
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
                  <Helpful questionId={q.id} value={q.helpful} />
                </Stack>
              </Card>
            </li>
          );
        })}
      </ol>
    );

  const unanswered = manager ? (
    <Card as="section" aria-label="Questions we couldn't answer">
      <Stack gap={10}>
        <CardHeader
          title="Questions we couldn't answer"
          titleAs="h2"
          subtitle="What the team asked that your documents do not cover"
        />
        {gaps.length === 0 ? (
          <EmptyState>Every question so far found its answer.</EmptyState>
        ) : (
          <ul className="m-stack" style={{ gap: 8, margin: 0, paddingLeft: 18 }}>
            {gaps.map((g) => (
              <li key={g.id} dir="auto">
                {g.question}
                <span className="m-meta">
                  {' '}
                  · {g.askedBy ?? 'Someone'}, {agoLabel(g.createdAt, now)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <a href="/app/settings/knowledge">Add a source in Settings › Knowledge</a>
      </Stack>
    </Card>
  ) : null;

  const off = !enabled ? (
    <Card>
      <EmptyState title="The Knowledge Officer is part of the Full package">
        Ask your Marsa contact to add it: it answers the team&rsquo;s process questions from your documents.
      </EmptyState>
    </Card>
  ) : null;

  return (
    <AppScreen
      active="ask"
      desktop={
        <>
          <PageHead
            eyebrow="Knowledge Officer"
            title="Ask"
            sub="Answers from your procedures and customer rules, with the source of every sentence."
          />
          {off ?? (
            <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div className="m-stack" style={{ flex: '3 1 520px', minWidth: 0, gap: 16 }}>
                {thread}
                <Card as="section" aria-label="Ask">
                  <AskBox initial={prefill} suggestions={conversation.length ? [] : suggestions} />
                </Card>
              </div>
              {unanswered ? (
                <aside style={{ flex: '2 1 300px', minWidth: 0 }} aria-label="For managers">
                  {unanswered}
                </aside>
              ) : null}
            </div>
          )}
        </>
      }
      mobile={{
        title: 'Ask',
        subtitle: 'Knowledge Officer',
        back: { href: '/app/more', label: 'More' },
        tabBar: true,
        body: (
          <>
            <h1 className="m-sr">Ask</h1>
            {off ?? (
              <>
                {thread}
                <Card as="section" aria-label="Ask">
                  <AskBox
                    initial={prefill}
                    size="lg"
                    suggestions={conversation.length ? [] : suggestions.slice(0, 2)}
                  />
                </Card>
                {unanswered ? <MobileSection title="For managers">{unanswered}</MobileSection> : null}
              </>
            )}
          </>
        ),
      }}
    />
  );
}
