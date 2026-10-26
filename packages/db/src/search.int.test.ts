import { newTraceId } from '@marsa/core/trace';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { searchRepo } from './repos';
import { unwrap } from './scope';
import { connections, messages, organizations, quotes, shipments, supplierInvoices } from './schema';

// Global search (02 §2.3): references however they are typed, names, tax numbers, email domains, and
// LIKE wildcards taken literally.

const db = testDb();
let t: TestTenant;
afterAll(() => db.close());

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Search Freight' });
  const d = unwrap(db);
  const [customer] = await d
    .insert(organizations)
    .values({
      tenantId: t.id,
      name: 'Al Majid Trading LLC',
      nameNormalized: 'al majid trading',
      kind: 'customer',
      trn: '100234567800003',
      emailDomains: ['almajidtrading.ae'],
    })
    .returning({ id: organizations.id });
  const [supplier] = await d
    .insert(organizations)
    .values({
      tenantId: t.id,
      name: 'Gulf Line Haulage',
      nameNormalized: 'gulf line haulage',
      kind: 'supplier',
    })
    .returning({ id: organizations.id });
  await d.insert(shipments).values({
    tenantId: t.id,
    ref: 'SFR-10342',
    mode: 'sea_fcl',
    direction: 'import',
    customerId: customer!.id,
    refsNormalized: ['SFR10342', 'MSKU4821930', 'MEDUJA123456'],
  });
  await d.insert(quotes).values({ tenantId: t.id, number: 'Q-1194', customerId: customer!.id });
  await d.insert(supplierInvoices).values({
    tenantId: t.id,
    invoiceNumber: 'INV-20931',
    invoiceNumberNormalized: 'INV20931',
    supplierId: supplier!.id,
    currency: 'AED',
  });
  const [conn] = await d
    .insert(connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: connections.id });
  await d.insert(messages).values({
    tenantId: t.id,
    connectionId: conn!.id,
    channel: 'email',
    direction: 'inbound',
    externalId: `s-${newTraceId()}`,
    subject: 'Draft B/L for 100% check',
    fromAddress: 'docs@carrier.example',
    fromName: 'Carrier Docs',
  });
});

describe('global search', () => {
  it.each([
    ['MSKU 482-1930', 'shipments', 'SFR-10342'],
    ['msku48', 'shipments', 'SFR-10342'],
    ['10342', 'shipments', 'SFR-10342'],
    ['Al Majid', 'shipments', 'SFR-10342'],
    ['Q-1194', 'quotes', 'Q-1194'],
    ['inv 20931', 'invoices', 'INV-20931'],
    ['haulage', 'invoices', 'INV-20931'],
    ['Al Majid Trading', 'organizations', 'Al Majid Trading LLC'],
    ['100234567800003', 'organizations', 'Al Majid Trading LLC'],
    ['hassan@almajidtrading.ae', 'organizations', 'Al Majid Trading LLC'],
    ['draft b/l', 'messages', 'Draft B/L for 100% check'],
    ['carrier.example', 'messages', 'Draft B/L for 100% check'],
  ] as const)('%s finds %s %s', async (q, group, label) => {
    const r = await searchRepo.search(t.scope, q);
    const labels = (r[group] as Array<Record<string, unknown>>).map(
      (x) => x.ref ?? x.number ?? x.invoiceNumber ?? x.name ?? x.subject,
    );
    expect(labels).toContain(label);
  });

  it('wildcards are literal and one letter searches nothing', async () => {
    expect((await searchRepo.search(t.scope, '100%')).messages).toHaveLength(1);
    expect(Object.values(await searchRepo.search(t.scope, '%_')).flat()).toEqual([]);
    expect(Object.values(await searchRepo.search(t.scope, 'a')).flat()).toEqual([]);
    // A legal suffix alone is not a company name.
    expect((await searchRepo.search(t.scope, 'LLC')).organizations).toEqual([]);
  });
});
