import { routeContacts } from '@marsa/core/freight';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { organizationsRepo, rateRequestsRepo, supplierContactsRepo as repo } from './repos';
import { unwrap } from './scope';
import {
  connections,
  contacts,
  messages,
  organizations,
  rateObservations,
  rateRequestRecipients,
} from './schema';
import { and, eq } from 'drizzle-orm';

// A supplier's contacts (B271): add, edit, deactivate, default, priority, the per-leg setting, the
// address list kept in step with the partner form, and suggestions from past emails.

const db = testDb();
let t: TestTenant;
afterAll(() => db.close());
beforeAll(async () => {
  t = await createTestTenant(db);
});

const input = (over: Partial<Parameters<typeof repo.addSupplierContact>[2]> = {}) => ({
  name: 'Rashid Al Marri',
  email: 'rashid@gulfstream.example',
  phone: null,
  roleTitle: 'Export desk',
  notes: null,
  priority: 1,
  coverage: { modes: [], legs: ['main' as const], lanes: [], cargo: [] },
  ...over,
});

async function supplier(
  kind: 'partner_agent' | 'carrier' | 'customer' = 'partner_agent',
  emails: string[] = [],
) {
  const [o] = await unwrap(db)
    .insert(organizations)
    .values({
      tenantId: t.id,
      name: `Supplier ${crypto.randomUUID().slice(0, 6)}`,
      nameNormalized: crypto.randomUUID(),
      kind,
      emails,
    })
    .returning({ id: organizations.id });
  return o!.id;
}

const orgOf = async (id: string) =>
  (await unwrap(db).select().from(organizations).where(eq(organizations.id, id)))[0]!;

describe('supplier contacts (B271)', () => {
  it('adds contacts: the first is the default, addresses join the company’s list, no duplicates', async () => {
    const id = await supplier();
    const first = await repo.addSupplierContact(t.scope, id, input());
    const second = await repo.addSupplierContact(
      t.scope,
      id,
      input({ name: 'Priya Nair', email: 'Priya@Gulfstream.example', priority: 2 }),
    );
    expect(first.ok && second.ok).toBe(true);
    const list = await repo.listSupplierContacts(t.scope, id);
    expect(list.map((c) => [c.name, c.isDefault, c.email])).toEqual([
      ['Rashid Al Marri', true, 'rashid@gulfstream.example'],
      ['Priya Nair', false, 'priya@gulfstream.example'],
    ]);
    const org = await orgOf(id);
    expect(org.emails).toEqual(['rashid@gulfstream.example', 'priya@gulfstream.example']);
    expect(org.emailDomains).toEqual(['gulfstream.example']);
    // The same address again, in any case, is refused.
    expect(
      await repo.addSupplierContact(t.scope, id, input({ email: ' RASHID@gulfstream.example' })),
    ).toEqual({
      ok: false,
      reason: 'duplicate_email',
    });
  });

  it('a customer is not a supplier: no contacts added through here', async () => {
    const id = await supplier('customer');
    expect(await repo.addSupplierContact(t.scope, id, input())).toEqual({ ok: false, reason: 'not_found' });
    expect(await repo.getSupplier(t.scope, id)).toBeNull();
  });

  it('edits a contact, refusing another contact’s address', async () => {
    const id = await supplier();
    const a = await repo.addSupplierContact(t.scope, id, input());
    await repo.addSupplierContact(t.scope, id, input({ name: 'B', email: 'b@gulfstream.example' }));
    if (!a.ok) throw new Error('not added');
    expect(await repo.updateSupplierContact(t.scope, a.id, input({ email: 'b@gulfstream.example' }))).toEqual(
      {
        ok: false,
        reason: 'duplicate_email',
      },
    );
    const coverage = {
      modes: ['sea_fcl' as const],
      legs: ['main' as const],
      lanes: [{ side: 'origin' as const, level: 'port' as const, code: 'AEJEA' }],
      cargo: ['reefer' as const],
    };
    expect((await repo.updateSupplierContact(t.scope, a.id, input({ priority: 3, coverage }))).ok).toBe(true);
    const [c] = (await repo.listSupplierContacts(t.scope, id)).filter((x) => x.id === a.id);
    expect(c).toMatchObject({ priority: 3, coverage });
  });

  it('deactivating the default leaves no default; an inactive contact cannot be made the default', async () => {
    const id = await supplier();
    const a = await repo.addSupplierContact(t.scope, id, input());
    const b = await repo.addSupplierContact(t.scope, id, input({ name: 'B', email: 'b@gulfstream.example' }));
    if (!a.ok || !b.ok) throw new Error('not added');
    await repo.setContactActive(t.scope, a.id, false);
    let list = await repo.listSupplierContacts(t.scope, id);
    expect(list.map((c) => [c.name, c.active, c.isDefault])).toEqual([
      ['B', true, false],
      ['Rashid Al Marri', false, false],
    ]);
    expect(await repo.setDefaultContact(t.scope, a.id)).toEqual({ ok: false, reason: 'inactive' });
    expect((await repo.setDefaultContact(t.scope, b.id)).ok).toBe(true);
    await repo.setContactActive(t.scope, a.id, true);
    expect((await repo.setDefaultContact(t.scope, a.id)).ok).toBe(true);
    list = await repo.listSupplierContacts(t.scope, id);
    // One default at a time.
    expect(list.filter((c) => c.isDefault).map((c) => c.id)).toEqual([a.id]);
  });

  it('asks the top contact or the top N, clamped to 1–5', async () => {
    const id = await supplier();
    expect((await repo.getSupplier(t.scope, id))!.contactsPerLeg).toBe(1);
    expect(await repo.setContactsPerLeg(t.scope, id, 3)).toBe(true);
    expect((await repo.getSupplier(t.scope, id))!.contactsPerLeg).toBe(3);
    await repo.setContactsPerLeg(t.scope, id, 40);
    expect((await repo.getSupplier(t.scope, id))!.contactsPerLeg).toBe(5);
  });

  it('the partner form’s address list: a new address is a contact, one taken off is deactivated', async () => {
    const saved = await organizationsRepo.savePartner(t.scope, null, {
      name: `Najd Gate ${crypto.randomUUID().slice(0, 6)}`,
      country: 'SA',
      emails: ['rates@najd.example'],
      covers: [],
      services: [],
      preferred: false,
      language: 'en',
      type: 'agent',
    });
    if (!saved.ok) throw new Error('not saved');
    let list = await repo.listSupplierContacts(t.scope, saved.id);
    expect(list.map((c) => [c.email, c.isDefault, c.active])).toEqual([['rates@najd.example', true, true]]);
    const org = await orgOf(saved.id);
    await organizationsRepo.savePartner(t.scope, saved.id, {
      name: org.name,
      country: 'SA',
      emails: ['ops@najd.example'],
      covers: [],
      services: [],
      preferred: false,
      language: 'en',
      type: 'agent',
    });
    list = await repo.listSupplierContacts(t.scope, saved.id);
    expect(list.map((c) => [c.email, c.isDefault, c.active])).toEqual([
      ['ops@najd.example', true, true],
      ['rates@najd.example', false, false],
    ]);
    // Put back on the list: active again (the default stays where it is).
    await organizationsRepo.savePartner(t.scope, saved.id, {
      name: org.name,
      country: 'SA',
      emails: ['ops@najd.example', 'rates@najd.example'],
      covers: [],
      services: [],
      preferred: false,
      language: 'en',
      type: 'agent',
    });
    list = await repo.listSupplierContacts(t.scope, saved.id);
    expect(list.map((c) => [c.email, c.isDefault, c.active])).toEqual([
      ['ops@najd.example', true, true],
      ['rates@najd.example', false, true],
    ]);
  });

  it('suggestions from past emails: a new sender is added inactive; confirming activates with the tags', async () => {
    const id = await supplier('carrier', ['rates@line.example']);
    await repo.addSupplierContact(
      t.scope,
      id,
      input({ email: 'rates@line.example', coverage: { modes: [], legs: [], lanes: [], cargo: [] } }),
    );
    const coverage = {
      modes: ['sea_fcl' as const],
      legs: ['main' as const],
      lanes: [{ side: 'origin' as const, level: 'port' as const, code: 'AEJEA' }],
      cargo: [],
    };
    expect(
      await repo.suggestContact(t.scope, id, { email: 'omar@line.example', name: 'Omar', coverage }),
    ).toBe('added');
    // The known, untagged address gets the suggestion beside it; twice is no news.
    expect(
      await repo.suggestContact(t.scope, id, { email: 'rates@line.example', name: null, coverage }),
    ).toBe('suggested');
    expect(
      await repo.suggestContact(t.scope, id, { email: 'rates@line.example', name: null, coverage }),
    ).toBe('unchanged');
    let list = await repo.listSupplierContacts(t.scope, id);
    const omar = list.find((c) => c.email === 'omar@line.example')!;
    expect(omar).toMatchObject({
      active: false,
      isDefault: false,
      addedBy: 'rate_memory',
      suggestedCoverage: coverage,
    });
    expect((await repo.suggestionCounts(t.scope)).get(id)).toBe(2);
    // An inactive suggestion is never routed to.
    const routable = (await repo.routableContacts(t.scope, [id])).get(id)!;
    expect(
      routeContacts(routable, {
        mode: 'sea_fcl',
        leg: 'main',
        origin: { code: 'AEJEA', country: 'AE' },
        destination: { code: 'NLRTM', country: 'NL' },
        cargo: ['general'],
      }).picks.map((p) => p.email),
    ).toEqual(['rates@line.example']);
    // Confirmed with an edit: the person's tags win.
    const edited = { ...coverage, modes: ['sea_lcl' as const] };
    expect((await repo.decideSuggestion(t.scope, omar.id, { confirm: true, coverage: edited })).ok).toBe(
      true,
    );
    const rates = list.find((c) => c.email === 'rates@line.example')!;
    expect((await repo.decideSuggestion(t.scope, rates.id, { confirm: false })).ok).toBe(true);
    // Dismissed stays dismissed.
    expect(
      await repo.suggestContact(t.scope, id, { email: 'rates@line.example', name: null, coverage }),
    ).toBe('unchanged');
    list = await repo.listSupplierContacts(t.scope, id);
    expect(list.find((c) => c.id === omar.id)).toMatchObject({
      active: true,
      coverage: edited,
      suggestedCoverage: null,
    });
    expect(list.find((c) => c.id === rates.id)).toMatchObject({
      coverage: { modes: [], legs: [], lanes: [], cargo: [] },
      suggestedCoverage: null,
    });
    // A tagged contact is never second-guessed.
    expect(await repo.suggestContact(t.scope, id, { email: 'omar@line.example', name: null, coverage })).toBe(
      'unchanged',
    );
  });

  it('reply history per contact feeds the routing', async () => {
    const id = await supplier();
    const a = await repo.addSupplierContact(t.scope, id, input());
    if (!a.ok) throw new Error('not added');
    const r = await rateRequestsRepo.createRateRequest(t.scope, {
      quoteId: null,
      lane: { sentAt: new Date(Date.now() - 3 * 3_600_000).toISOString() },
      cargo: {},
      deadlineAt: new Date(),
      partnerIds: [id],
      now: new Date(),
    });
    await unwrap(db)
      .update(rateRequestRecipients)
      .set({ contactId: a.id, status: 'replied', repliedAt: new Date() })
      .where(and(eq(rateRequestRecipients.rateRequestId, r.id), eq(rateRequestRecipients.partnerId, id)));
    const [c] = await repo.listSupplierContacts(t.scope, id);
    expect(c!.stats.asked).toBe(1);
    expect(c!.stats.answered).toBe(1);
    expect(c!.stats.medianReplyHours).toBeCloseTo(3, 0);
    const routable = (await repo.routableContacts(t.scope, [id])).get(id)!;
    expect(routable[0]!.stats).toMatchObject({ asked: 1, answered: 1 });
  });

  it('contacts of a customer are untouched by the supplier functions', async () => {
    const id = await supplier('customer');
    await unwrap(db)
      .insert(contacts)
      .values({ tenantId: t.id, organizationId: id, name: 'Li Wei', email: 'li@zenith.example' });
    const [c] = await unwrap(db).select().from(contacts).where(eq(contacts.organizationId, id));
    expect(await repo.setContactActive(t.scope, c!.id, false)).toEqual({ ok: false, reason: 'not_found' });
  });

  it('rate memory: senders grouped under their supplier, suggested with what they quoted', async () => {
    const line = await supplier('carrier', ['rates@seaways.example']);
    await unwrap(db)
      .update(organizations)
      .set({ name: 'Seaways Shipping LLC', emailDomains: ['seaways.example'] })
      .where(eq(organizations.id, line));
    const [conn] = await unwrap(db)
      .insert(connections)
      .values({ tenantId: t.id, kind: 'mail_import', displayName: 'Import' })
      .returning({ id: connections.id });
    let n = 0;
    const quoted = async (
      from: string,
      fromName: string,
      lane: { mode: 'sea_fcl' | 'air'; o: string; d: string },
      partyName: string | null = null,
      organizationId: string | null = null,
    ) => {
      n++;
      const [m] = await unwrap(db)
        .insert(messages)
        .values({
          tenantId: t.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: `hist-${n}-${crypto.randomUUID()}`,
          fromAddress: from,
          fromName,
        })
        .returning({ id: messages.id });
      await unwrap(db)
        .insert(rateObservations)
        .values({
          tenantId: t.id,
          kind: 'bought',
          mode: lane.mode,
          originCode: lane.o,
          originText: lane.o,
          destinationCode: lane.d,
          destinationText: lane.d,
          unit: lane.mode === 'air' ? 'per_kg' : 'per_20',
          priceMinor: 100_000,
          currency: 'USD',
          observedAt: new Date(),
          sourceMessageId: m!.id,
          sourceKind: 'partner_reply',
          confidence: 0.9,
          organizationId,
          evidence: { fields: {}, partyName },
          dedupeKey: crypto.randomUUID(),
        });
    };
    // Two people at the line (by its domain), one on Gmail who signs with the line's name, one unknown.
    await quoted('Rashid@Seaways.example', 'Rashid Al Marri', { mode: 'sea_fcl', o: 'AEJEA', d: 'NLRTM' });
    await quoted('rashid@seaways.example', 'Rashid Al Marri', { mode: 'sea_fcl', o: 'AEJEA', d: 'DEHAM' });
    await quoted(
      'priya.n@gmail.com',
      'Priya N',
      { mode: 'sea_fcl', o: 'CNSHA', d: 'AEJEA' },
      'Seaways Shipping',
    );
    await quoted('someone@gmail.com', 'Someone', { mode: 'air', o: 'CNPVG', d: 'AEDXB' }, null);
    const out = await repo.suggestFromRateMemory(t.scope);
    expect(out.added).toBe(2);
    expect(out.unmatched).toBeGreaterThanOrEqual(1);
    const list = await repo.listSupplierContacts(t.scope, line);
    const rashid = list.find((c) => c.email === 'rashid@seaways.example')!;
    expect(rashid).toMatchObject({ name: 'Rashid Al Marri', active: false, addedBy: 'rate_memory' });
    expect(rashid.suggestedCoverage).toEqual({
      modes: ['sea_fcl'],
      legs: ['main'],
      lanes: [
        { side: 'origin', level: 'port', code: 'AEJEA' },
        { side: 'destination', level: 'port', code: 'DEHAM' },
        { side: 'destination', level: 'port', code: 'NLRTM' },
      ],
      cargo: [],
    });
    expect(list.find((c) => c.email === 'priya.n@gmail.com')?.suggestedCoverage?.lanes).toEqual([
      { side: 'origin', level: 'port', code: 'CNSHA' },
      { side: 'destination', level: 'port', code: 'AEJEA' },
    ]);
    // Suggestions only: no address joins the company before a person confirms; the unknown Gmail sender
    // was given to nobody.
    expect((await orgOf(line)).emails).toEqual(['rates@seaways.example']);
    expect((await repo.decideSuggestion(t.scope, rashid.id, { confirm: true })).ok).toBe(true);
    expect((await orgOf(line)).emails).toEqual(['rates@seaways.example', 'rashid@seaways.example']);
    // Run again (another email read): nothing new.
    expect(await repo.suggestFromRateMemory(t.scope, { email: 'rashid@seaways.example' })).toMatchObject({
      added: 0,
      suggested: 0,
    });
  });

  it('review fixes: tagged desks survive the address list, a reactivated sole contact is the default, one supplier at a time', async () => {
    const saved = await organizationsRepo.savePartner(t.scope, null, {
      name: `Tuwaiq ${crypto.randomUUID().slice(0, 6)}`,
      country: 'SA',
      emails: ['rates@tuwaiq.example'],
      covers: [],
      services: [],
      preferred: false,
      language: 'en',
      type: 'agent',
    });
    if (!saved.ok) throw new Error('not saved');
    const desk = await repo.addSupplierContact(
      t.scope,
      saved.id,
      input({
        name: 'Turki',
        email: 'turki@tuwaiq.example',
        coverage: { modes: [], legs: ['destination_delivery'], lanes: [], cargo: [] },
      }),
    );
    if (!desk.ok) throw new Error('no desk');
    // A CSV or the form saved with only the mailbox: the tagged desk stays, and so does its address.
    const org = await orgOf(saved.id);
    await organizationsRepo.savePartner(t.scope, saved.id, {
      name: org.name,
      country: 'SA',
      emails: ['rates@tuwaiq.example'],
      covers: [],
      services: [],
      preferred: false,
      language: 'en',
      type: 'agent',
    });
    const list = await repo.listSupplierContacts(t.scope, saved.id);
    expect(list.find((c) => c.id === desk.id)?.active).toBe(true);
    expect((await orgOf(saved.id)).emails).toContain('turki@tuwaiq.example');
    // Another supplier's page cannot change this contact.
    const other = await supplier();
    expect(await repo.setContactActive(t.scope, desk.id, false, { supplierId: other })).toEqual({
      ok: false,
      reason: 'not_found',
    });
    // The only contact deactivated, then back: the default again.
    const solo = await supplier();
    const c = await repo.addSupplierContact(t.scope, solo, input({ email: 'solo@x.example' }));
    if (!c.ok) throw new Error('no contact');
    await repo.setContactActive(t.scope, c.id, false);
    await repo.setContactActive(t.scope, c.id, true);
    expect((await repo.listSupplierContacts(t.scope, solo))[0]).toMatchObject({
      active: true,
      isDefault: true,
    });
  });
});
