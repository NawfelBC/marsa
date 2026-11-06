import type { ContactRouting, LegPlan } from '@marsa/core/freight';
import { displayOrganizationName } from '@marsa/core/names';
import { Badge, DesktopOnly, MobileOnly, type Tone } from '@marsa/ui';
import { ChangeContactForm } from './supplier-forms';

// Legs and contacts (B271): for each leg, who at each supplier is asked and why, where it stands (planned,
// sent, awaiting, replied, rate received) and the rate; before the batch is approved a person can send a
// supplier's request to another of its contacts, or pick one when none fitted.

export interface LegContactRecipient {
  partnerId: string;
  name: string;
  leg: string;
  status: string;
  chasedAt: Date | null;
  flaggedAt: Date | null;
  contactId: string | null;
  routing: unknown;
}

interface Props {
  quoteId: string;
  plan: LegPlan;
  legName: Record<string, string>;
  recipients: LegContactRecipient[];
  /** The latest reply of each supplier and its rate in words ("AED 4,500"), or null without a price. */
  rateOf: (partnerId: string) => { replied: boolean; rate: string | null };
  notSent: boolean;
  /** Each supplier's active contacts with an email, for "Change contact"; null when it cannot be changed. */
  contactOptions: Record<string, Array<{ id: string; name: string; email: string }>> | null;
  actingAs: string | null;
  /** Legs the company prices itself (B260): shown in their place, with the price from its tariff. */
  ownTariff: Array<{ leg: string; label: string; rate: string }>;
}

const status = (
  r: LegContactRecipient,
  notSent: boolean,
  reply: { replied: boolean; rate: string | null },
) =>
  r.status === 'needs_pick'
    ? // Once the batch went out without them, they were not asked.
      { tone: 'warn' as Tone, label: notSent ? 'Needs a human pick' : 'Not asked: no contact fits' }
    : notSent
      ? { tone: 'muted' as Tone, label: 'Planned' }
      : reply.rate
        ? { tone: 'ok' as Tone, label: 'Rate received' }
        : r.status === 'declined'
          ? { tone: 'muted' as Tone, label: 'Declined' }
          : reply.replied || r.status === 'replied'
            ? { tone: 'info' as Tone, label: 'Replied' }
            : r.chasedAt || r.flaggedAt || r.status === 'no_reply'
              ? { tone: 'warn' as Tone, label: 'Awaiting, followed up' }
              : { tone: 'info' as Tone, label: 'Sent' };

const routingOf = (raw: unknown): ContactRouting | null => {
  const r = raw as ContactRouting | null;
  return r && Array.isArray(r.picks) ? r : null;
};

export function LegContacts(p: Props) {
  const order = new Map(p.plan.legs.map((l, i) => [l.key as string, i]));
  const rows = [...p.recipients]
    .filter((r) => p.plan.legs.length <= 1 || order.has(r.leg))
    .sort(
      (a, b) =>
        (order.get(a.leg) ?? 9) - (order.get(b.leg) ?? 9) ||
        Number(b.status !== 'needs_pick') - Number(a.status !== 'needs_pick') ||
        a.name.localeCompare(b.name),
    )
    .map((r) => {
      const routing = routingOf(r.routing);
      const reply = p.rateOf(r.partnerId);
      return {
        r,
        routing,
        who: routing?.picks.map((x) => x.name).join(', ') || null,
        // "priority 1" stays on one line.
        reason:
          (routing?.kind === 'needs_pick' ? routing.note : (routing?.picks[0]?.reason ?? null))?.replace(
            /priority (\d+)/,
            'priority\u00a0$1',
          ) ?? null,
        fallback: routing?.kind === 'fallback',
        st: status(r, p.notSent, reply),
        rate: reply.rate,
        options:
          p.contactOptions && (r.status === 'pending' || r.status === 'needs_pick')
            ? (p.contactOptions[r.partnerId] ?? [])
            : null,
      };
    });
  if (rows.length === 0) return null;
  const own = p.ownTariff.filter((o) => order.has(o.leg));
  const legOf = (key: string) => p.legName[key] ?? 'Main freight';
  const change = (x: (typeof rows)[number]) =>
    x.options ? (
      <ChangeContactForm
        quoteId={p.quoteId}
        partnerId={x.r.partnerId}
        supplierName={displayOrganizationName(x.r.name)}
        current={x.r.contactId}
        options={x.options}
        actingAs={p.actingAs}
      />
    ) : null;
  const contact = (x: (typeof rows)[number]) => (
    <div className="stack" style={{ gap: 2 }}>
      <span>
        <strong>{displayOrganizationName(x.r.name)}</strong>
        {x.who && x.who !== x.r.name ? <> · {x.who}</> : null}
        {x.fallback ? (
          <>
            {' '}
            <Badge tone="warn">Fallback</Badge>
          </>
        ) : null}
      </span>
      {x.reason ? <span className="meta">{x.reason}</span> : null}
    </div>
  );
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3 className="h2">Legs and contacts</h3>
      <DesktopOnly>
        <div className="panel tbl-wrap" tabIndex={0}>
          <table className="tbl compact" aria-label="Legs and contacts">
            <thead>
              <tr>
                <th scope="col">Leg</th>
                <th scope="col">Supplier and contact</th>
                <th scope="col">Status</th>
                <th scope="col" className="r">
                  Rate
                </th>
                {p.contactOptions ? (
                  <th scope="col">
                    <span className="sr-only">Change contact</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.r.partnerId}>
                  <td>{legOf(x.r.leg)}</td>
                  <td>{contact(x)}</td>
                  <td>
                    <Badge tone={x.st.tone}>{x.st.label}</Badge>
                  </td>
                  <td className="r num">{x.rate ?? <span className="meta">—</span>}</td>
                  {p.contactOptions ? <td>{change(x)}</td> : null}
                </tr>
              ))}
              {own.map((o) => (
                <tr key={`own-${o.leg}`}>
                  <td>{legOf(o.leg)}</td>
                  <td>
                    <div className="stack" style={{ gap: 2 }}>
                      <strong>Your own tariff</strong>
                      <span className="meta">{o.label}</span>
                    </div>
                  </td>
                  <td>
                    <Badge tone="muted">Not asked</Badge>
                  </td>
                  <td className="r num">{o.rate}</td>
                  {p.contactOptions ? <td /> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DesktopOnly>
      <MobileOnly>
        <ul className="group plain-list" aria-label="Legs and contacts">
          {rows.map((x) => (
            <li key={x.r.partnerId} className="item stack" style={{ alignItems: 'stretch', gap: 6 }}>
              <span className="meta">{legOf(x.r.leg)}</span>
              {contact(x)}
              <span className="cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
                <Badge tone={x.st.tone}>{x.st.label}</Badge>
                {x.rate ? <strong className="num">{x.rate}</strong> : null}
              </span>
              {change(x)}
            </li>
          ))}
          {own.map((o) => (
            <li key={`own-${o.leg}`} className="item stack" style={{ alignItems: 'stretch', gap: 6 }}>
              <span className="meta">{legOf(o.leg)}</span>
              <div className="stack" style={{ gap: 2 }}>
                <strong>Your own tariff</strong>
                <span className="meta">{o.label}</span>
              </div>
              <span className="cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
                <Badge tone="muted">Not asked</Badge>
                <strong className="num">{o.rate}</strong>
              </span>
            </li>
          ))}
        </ul>
      </MobileOnly>
    </div>
  );
}
