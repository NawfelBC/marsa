import 'server-only';
import { samePhone } from '@marsa/core/inbound';
import { displayOrganizationName } from '@marsa/core/names';
import { briefsRepo, conciergeRepo, messagesRepo, tenantsRepo, usersRepo, type TenantDb } from '@marsa/db';
import { conversation, type SimItem } from './view';

// What the WhatsApp simulator shows (09 §3.8), for the operator's page and the kiosk link alike: the
// demo number's contacts (the brief's recipients first) and the picked conversation.

export interface Contact {
  number: string;
  name: string;
  owner: boolean;
}

export async function loadSimulator(scope: TenantDb, picked: string | null) {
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
  return { tenant, contacts, contact, items };
}
