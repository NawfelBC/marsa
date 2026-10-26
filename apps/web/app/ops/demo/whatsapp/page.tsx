import { samePhone } from '@marsa/core/inbound';
import { displayOrganizationName } from '@marsa/core/names';
import {
  briefsRepo,
  conciergeRepo,
  forTenant,
  messagesRepo,
  opsRepo,
  systemContext,
  tenantsRepo,
  usersRepo,
} from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Card, EmptyState, LogoMark, PageHead } from '@marsa/ui';
import type { Metadata } from 'next';
import { AutoRefresh } from '@/app/_components/auto-refresh';
import { db } from '@/lib/server';
import { opsContext, param, type SearchParams } from '../../_lib/context';
import { pickDemoTenant } from '../../_lib/demo';
import { conversation, type SimItem } from './_lib/view';
import { Composer, SendBriefNow } from './forms';

export const metadata: Metadata = { title: 'WhatsApp simulator' };

// The WhatsApp phone simulator (09 §3.8, Owner brief mockup): the demo tenant's number and the people it
// talks to. The owner's conversation shows each morning brief as the template card with its buttons;
// typing as a contact goes through the same inbound path as real WhatsApp, so the crew answers for real.

interface Contact {
  number: string;
  name: string;
  owner: boolean;
}

export default async function WhatsAppSimulatorPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId } = await opsContext(sp);
  const listed = pickDemoTenant(await opsRepo.listTenantsForOps(op), tenantId);
  if (!listed) {
    return (
      <>
        <PageHead eyebrow="Demo" title="WhatsApp simulator" />
        <Card>
          <EmptyState title="No demo tenant">Run the seed to create the demo tenant.</EmptyState>
        </Card>
      </>
    );
  }
  const scope = forTenant(db(), systemContext(listed.id, currentTraceId()));
  const [tenant, rules, team, threads, customers] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    usersRepo.listUsers(scope),
    messagesRepo.whatsappConversations(scope),
    conciergeRepo.customerContacts(scope, 200),
  ]);
  // The brief's recipients first (the owner by default), then everyone the number has talked to.
  const recipients = rules.brief.recipients.length
    ? team.filter((u) => rules.brief.recipients.includes(u.id))
    : team.filter((u) => u.role === 'owner');
  const contacts: Contact[] = recipients
    .filter((u) => u.isActive && u.whatsappPhone)
    .map((u) => ({ number: u.whatsappPhone!, name: u.salutation ?? u.name, owner: true }));
  const customerName = (number: string) => {
    const c = customers.find((x) => samePhone(x.whatsappPhone, number));
    return c ? `${c.name} · ${displayOrganizationName(c.organizationName)}` : null;
  };
  for (const t of threads) {
    if (contacts.some((c) => samePhone(c.number, t.number))) continue;
    const user = team.find((u) => samePhone(u.whatsappPhone, t.number));
    contacts.push({
      number: t.number,
      name: user ? (user.salutation ?? user.name) : (customerName(t.number) ?? t.number),
      owner: Boolean(user),
    });
  }
  // Customers who have not written yet, so a demo can start their conversation (09 §2 scenario 4).
  for (const c of customers) {
    if (!c.whatsappPhone || contacts.some((x) => samePhone(x.number, c.whatsappPhone))) continue;
    contacts.push({ number: c.whatsappPhone, name: customerName(c.whatsappPhone)!, owner: false });
  }
  const picked = param(sp, 'c');
  const contact = contacts.find((c) => picked && samePhone(c.number, picked)) ?? contacts[0] ?? null;

  let items: SimItem[] = [];
  if (contact) {
    const user = team.find((u) => samePhone(u.whatsappPhone, contact.number));
    const [briefs, lines] = await Promise.all([
      user ? briefsRepo.recentBriefs(scope, 60) : Promise.resolve([]),
      messagesRepo.whatsappThread(scope, contact.number),
    ]);
    items = conversation(
      briefs
        .filter((b) => b.recipientUserId === user?.id && b.sentAt && b.content.channel === 'whatsapp')
        .map((b) => ({
          id: b.id,
          sentAt: b.sentAt!,
          text: b.textRendered,
          flaggedMinor: Number(
            (b.content.figures as { flaggedMinor?: number } | undefined)?.flaggedMinor ?? 0,
          ),
        })),
      lines,
      tenant.timezone,
    );
  }
  const href = (c: Contact) => `/ops/demo/whatsapp?tenant=${listed.id}&c=${encodeURIComponent(c.number)}`;

  return (
    <>
      <AutoRefresh seconds={3} />
      <PageHead
        eyebrow={`Demo · ${tenant.name}`}
        title="WhatsApp simulator"
        sub="The demo tenant's WhatsApp number. Type as a contact: the message arrives as real WhatsApp would."
        actions={<SendBriefNow tenantId={listed.id} />}
      />
      <div className="wa-layout">
        <nav className="wa-contacts" aria-label="Conversations">
          {contacts.map((c) => (
            <a
              key={c.number}
              href={href(c)}
              className={c === contact ? 'wa-contact is-on' : 'wa-contact'}
              aria-current={c === contact ? 'page' : undefined}
            >
              <span className="wa-contact-name">{c.name}</span>
              <span className="wa-contact-sub">{c.owner ? `Morning brief · ${c.number}` : c.number}</span>
            </a>
          ))}
          {contacts.length === 0 ? <span className="m-meta">No one has a WhatsApp number yet.</span> : null}
        </nav>
        {contact ? (
          <section className="wa-phone" aria-label={`Conversation with ${contact.name}`}>
            <header className="wa-head">
              <LogoMark />
              <div className="wa-head-text">
                <span className="wa-head-title">
                  {contact.owner ? 'Marsa · Chief of Staff' : 'Marsa · Customer Service'}
                </span>
                <span className="wa-head-sub">Business account · {tenant.name}</span>
              </div>
            </header>
            {/* Reversed column: the conversation opens at its latest message, like a phone. */}
            <div className="wa-body" role="log" aria-label="Messages">
              <div className="wa-items">
                {items.length === 0 ? <span className="wa-day">No messages yet</span> : null}
                {items.map((item) => (
                  <Item key={item.key} item={item} />
                ))}
              </div>
            </div>
            <Composer
              tenantId={listed.id}
              number={contact.number}
              placeholder={contact.owner ? 'Ask your crew anything' : `Message as ${contact.name}`}
              voice={!contact.owner}
            />
          </section>
        ) : null}
      </div>
    </>
  );
}

function Item({ item }: { item: SimItem }) {
  if (item.kind === 'day') return <span className="wa-day">{item.label}</span>;
  if (item.kind === 'message') {
    return (
      <div className={item.mine ? 'wa-bubble is-mine' : 'wa-bubble'}>
        <span className="wa-text">{item.text}</span>
        <span className="wa-time">{item.time}</span>
      </div>
    );
  }
  const c = item.card;
  return (
    <>
      <div className="wa-bubble wa-brief">
        <span className="wa-brief-greeting">{c.greeting}</span>
        <div className="wa-brief-block">
          <span className="wa-brief-title">{c.period}</span>
          {c.figures.map((f, i) => (
            <span key={i} className={f.warn ? 'is-warn' : undefined}>
              {f.text}
            </span>
          ))}
        </div>
        {c.decisionsTitle ? (
          <div className="wa-brief-block">
            <span className="wa-brief-title">{c.decisionsTitle}</span>
            {c.decisions.map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </div>
        ) : c.quiet ? (
          <div className="wa-brief-block">
            <span>{c.quiet}</span>
          </div>
        ) : null}
        <span className="wa-time">{item.time}</span>
      </div>
      <div className="wa-buttons">
        <a href="/app">Open Mission Control</a>
        <a href="/app/reports">Weekly report</a>
      </div>
    </>
  );
}
