import { LogoMark } from '@marsa/ui';
import type { Contact } from '../_lib/load';
import type { SimItem } from '../_lib/view';
import { Composer, type InboundAction } from '../forms';

// The simulator's phone and contact list (design/screens/OwnerBrief: a generic chat, no WhatsApp branding),
// shared by /ops/demo/whatsapp and the kiosk link: each passes the action its typing goes through and the
// fields that authorise it.

export function SimulatorView({
  tenantName,
  contacts,
  contact,
  items,
  hrefFor,
  action,
  fields,
}: {
  tenantName: string;
  contacts: Contact[];
  contact: Contact | null;
  items: SimItem[];
  hrefFor: (c: Contact) => string;
  action: InboundAction;
  fields: Record<string, string>;
}) {
  return (
    <div className="wa-layout">
      <nav className="wa-contacts" aria-label="Conversations">
        {contacts.map((c) => (
          <a
            key={c.number}
            href={hrefFor(c)}
            className={c === contact ? 'wa-contact is-on' : 'wa-contact'}
            aria-current={c === contact ? 'page' : undefined}
          >
            <span className="wa-contact-name">{c.name}</span>
            <span className="wa-contact-sub num">{c.owner ? `Morning brief · ${c.number}` : c.number}</span>
          </a>
        ))}
        {contacts.length === 0 ? <span className="meta">No one has a WhatsApp number yet.</span> : null}
      </nav>
      {contact ? (
        <section className="wa-phone" aria-label={`Conversation with ${contact.name}`}>
          <header className="wa-head">
            <LogoMark size={36} round />
            <span className="wa-head-text">
              <span className="wa-head-title">Marsa · {tenantName}</span>
              <span className="wa-head-sub">
                Business account · {contact.owner ? 'Chief of Staff' : 'Customer Service'}
              </span>
            </span>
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
            action={action}
            fields={{ ...fields, number: contact.number }}
            placeholder={contact.owner ? 'Ask your crew anything' : `Message as ${contact.name}`}
            voice={!contact.owner}
          />
        </section>
      ) : null}
    </div>
  );
}

function Item({ item }: { item: SimItem }) {
  if (item.kind === 'day') return <span className="wa-day">{item.label}</span>;
  if (item.kind === 'message') {
    return (
      <div className={item.mine ? 'wa-bubble is-mine' : 'wa-bubble'}>
        <span className="wa-text">{item.text}</span>
        <span className="wa-time num">{item.time}</span>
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
            <span key={i} className="num">
              {f}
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
        <span className="wa-time num">{item.time}</span>
      </div>
      <div className="wa-buttons">
        <a href="/app">Open Mission Control</a>
        <a href="/app/reports">Weekly report</a>
      </div>
    </>
  );
}
