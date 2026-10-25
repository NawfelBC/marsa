import { newTraceId } from '@marsa/core/trace';
import { notificationsRepo, organizationsRepo } from '@marsa/db';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { FakeMailer } from '../mailer/fake';
import { internalNotify, InternalNotifyRefused } from './internal-notify';

const db = testDb();
afterAll(() => db.close());

describe('internalNotify (D4, D5)', () => {
  it('emails and notifies users of the tenant', async () => {
    const t = await createTestTenant(db);
    const staff = await createTestUser(db, t.id, { role: 'staff', department: 'operations' });
    const mailer = new FakeMailer();
    const result = await internalNotify(
      { db, mailer },
      {
        tenantId: t.id,
        recipients: [{ userId: staff.id }],
        channels: ['email', 'in_app'],
        kind: 'system',
        title: 'Hello',
        body: 'Body',
        traceId: newTraceId(),
      },
    );
    expect(result).toEqual({ emailed: [staff.email], notified: [staff.id] });
    expect(mailer.lastTo(staff.email)?.mail.subject).toBe('Hello');
    expect(await notificationsRepo.countUnreadNotifications(t.scope, staff.id)).toBe(1);
  });

  it('refuses a user of another tenant and sends nothing at all', async () => {
    const a = await createTestTenant(db);
    const b = await createTestTenant(db);
    const bUser = await createTestUser(db, b.id, { role: 'manager' });
    const mailer = new FakeMailer();
    await expect(
      internalNotify(
        { db, mailer },
        {
          tenantId: a.id,
          recipients: [{ userId: a.owner.id }, { userId: bUser.id }],
          channels: ['email'],
          kind: 'system',
          title: 'x',
          traceId: newTraceId(),
        },
      ),
    ).rejects.toThrow(InternalNotifyRefused);
    expect(mailer.outbox).toHaveLength(0);
  });

  it('refuses external recipients such as a customer contact', async () => {
    const t = await createTestTenant(db);
    const org = await organizationsRepo.createOrganization(t.scope, {
      name: 'Al Majid Trading',
      kind: 'customer',
    });
    const contact = await organizationsRepo.createContact(t.scope, {
      organizationId: org.id,
      name: 'Hassan',
      email: 'hassan@almajid.example',
    });
    const mailer = new FakeMailer();
    const attempts: unknown[] = [
      { userId: contact.id },
      { email: 'hassan@almajid.example' },
      { userId: t.owner.id, email: 'x@y.z' },
      'hassan@almajid.example',
    ];
    for (const recipient of attempts) {
      await expect(
        internalNotify(
          { db, mailer },
          {
            tenantId: t.id,
            recipients: [recipient as never],
            channels: ['email'],
            kind: 'system',
            title: 'x',
            traceId: newTraceId(),
          },
        ),
      ).rejects.toThrow(InternalNotifyRefused);
    }
    expect(mailer.outbox).toHaveLength(0);
  });

  it('refuses inactive users', async () => {
    const t = await createTestTenant(db);
    const user = await createTestUser(db, t.id, { role: 'staff' });
    const { usersRepo } = await import('@marsa/db');
    await usersRepo.setUserActive(t.scope, user.id, false);
    await expect(
      internalNotify(
        { db, mailer: new FakeMailer() },
        {
          tenantId: t.id,
          recipients: [{ userId: user.id }],
          channels: ['email'],
          kind: 'system',
          title: 'x',
          traceId: newTraceId(),
        },
      ),
    ).rejects.toThrow(/not active/);
  });

  it('delivers to operators and the operator alert address', async () => {
    const t = await createTestTenant(db);
    const operator = await createTestUser(db, null, { role: 'operator' });
    const mailer = new FakeMailer();
    const result = await internalNotify(
      { db, mailer, operatorAlertEmail: 'alerts@marsa.example' },
      {
        tenantId: t.id,
        recipients: [{ userId: operator.id }, { operatorAlert: true }],
        channels: ['email', 'in_app'],
        kind: 'system',
        title: 'Alert',
        traceId: newTraceId(),
      },
    );
    expect(result.emailed.sort()).toEqual([operator.email, 'alerts@marsa.example'].sort());
    expect(result.notified).toEqual([]);
  });

  it('refuses the operator alert when no address is configured', async () => {
    await expect(
      internalNotify(
        { db, mailer: new FakeMailer() },
        {
          tenantId: null,
          recipients: [{ operatorAlert: true }],
          channels: ['email'],
          kind: 'system',
          title: 'x',
          traceId: newTraceId(),
        },
      ),
    ).rejects.toThrow(/OPERATOR_ALERT_EMAIL/);
  });
});
