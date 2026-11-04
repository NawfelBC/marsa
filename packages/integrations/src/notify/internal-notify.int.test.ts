import { err, ok } from '@marsa/core/result';
import { newTraceId } from '@marsa/core/trace';
import { notificationsRepo, organizationsRepo } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { FakeMailer } from '../mailer/fake';
import type { WhatsAppSender } from '../outbound/types';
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

  it("an email's button carries the whole address, not the app path", async () => {
    const t = await createTestTenant(db);
    const mailer = new FakeMailer();
    await internalNotify(
      { db, mailer, appUrl: 'https://app.marsa.example/' },
      {
        tenantId: t.id,
        recipients: [{ userId: t.owner.id }],
        channels: ['email'],
        kind: 'system',
        title: 'Results',
        link: '/app/reports/2026-W43',
        traceId: newTraceId(),
      },
    );
    expect(mailer.lastTo(t.owner.email)?.mail.text).toContain(
      'Open Marsa: https://app.marsa.example/app/reports/2026-W43',
    );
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

describe('internalNotify on WhatsApp (the owner brief, D25)', () => {
  const sender = () => {
    const sent: Array<{ to: string; template: string | null; text: string; key: string }> = [];
    const wa: WhatsAppSender = {
      adapter: 'whatsapp/test',
      sendText: async (to, text, key) => {
        sent.push({ to, template: null, text, key });
        return ok({ externalId: `x-${sent.length}`, messageId: null });
      },
      sendTemplate: async (to, template, rendered, key) => {
        sent.push({ to, template: template.name, text: rendered, key });
        return ok({ externalId: `x-${sent.length}`, messageId: null });
      },
    };
    return { wa, sent };
  };

  it('sends the template to the user’s WhatsApp number, keyed once per user', async () => {
    const t = await createTestTenant(db);
    await rawDb(db)
      .update(schema.users)
      .set({ whatsappPhone: '+971501234567' })
      .where(eq(schema.users.id, t.owner.id));
    const { wa, sent } = sender();
    const mailer = new FakeMailer();
    const result = await internalNotify(
      { db, mailer, whatsappFor: async () => wa },
      {
        tenantId: t.id,
        recipients: [{ userId: t.owner.id }],
        channels: ['whatsapp'],
        kind: 'system',
        title: 'Morning brief',
        whatsapp: {
          template: { name: 'marsa_morning_brief', language: 'en', params: ['Mr. Khalid'] },
          text: 'Good morning, Mr. Khalid',
          key: 'brief:2026-10-27',
        },
        traceId: newTraceId(),
      },
    );
    expect(sent).toEqual([
      {
        to: '+971501234567',
        template: 'marsa_morning_brief',
        text: 'Good morning, Mr. Khalid',
        key: `brief:2026-10-27:${t.owner.id}`,
      },
    ]);
    expect(result.whatsapp).toHaveLength(1);
    expect(mailer.outbox).toHaveLength(0);
  });

  it('a user without a number, or a failed send, gets the email instead', async () => {
    const t = await createTestTenant(db);
    const mailer = new FakeMailer();
    const result = await internalNotify(
      { db, mailer, whatsappFor: async () => sender().wa },
      {
        tenantId: t.id,
        recipients: [{ userId: t.owner.id }],
        channels: ['whatsapp'],
        kind: 'system',
        title: 'Morning brief',
        whatsapp: { text: 'Good morning', key: 'k' },
        traceId: newTraceId(),
      },
    );
    expect(result.fallbacks).toEqual([{ userId: t.owner.id, reason: 'no WhatsApp number' }]);
    expect(result.emailed).toEqual([t.owner.email]);
    await rawDb(db)
      .update(schema.users)
      .set({ whatsappPhone: '+971501234567' })
      .where(eq(schema.users.id, t.owner.id));
    const failing: WhatsAppSender = {
      adapter: 'whatsapp/down',
      sendText: async () => err({ kind: 'unavailable', message: 'WhatsApp is down', retryable: true }),
      sendTemplate: async () =>
        err({ kind: 'rejected', message: 'Template not approved yet', retryable: false }),
    };
    const again = await internalNotify(
      { db, mailer, whatsappFor: async () => failing },
      {
        tenantId: t.id,
        recipients: [{ userId: t.owner.id }],
        channels: ['whatsapp'],
        kind: 'system',
        title: 'Morning brief',
        whatsapp: {
          template: { name: 'marsa_morning_brief', language: 'en', params: [] },
          text: 'x',
          key: 'k2',
        },
        traceId: newTraceId(),
      },
    );
    expect(again.fallbacks).toEqual([{ userId: t.owner.id, reason: 'Template not approved yet' }]);
    expect(again.emailed).toEqual([t.owner.email]);
  });

  it("holds a demo tenant user's email unless the mailer is local, and still notifies in the app", async () => {
    const t = await createTestTenant(db, { isDemo: true });
    const mailer = new FakeMailer();
    const message = {
      tenantId: t.id,
      recipients: [{ userId: t.owner.id }, { operatorAlert: true as const }],
      channels: ['email', 'in_app'] as const,
      kind: 'system' as const,
      title: 'Your invitation',
      traceId: newTraceId(),
    };
    const held = await internalNotify(
      { db, mailer, operatorAlertEmail: 'alerts@marsa.example' },
      { ...message, channels: [...message.channels] },
    );
    expect(held.heldDemo).toEqual([t.owner.id]);
    expect(held.heldOperatorAlert).toBe(true);
    expect(held.emailed).toEqual([]);
    expect(held.notified).toEqual([t.owner.id]);
    expect(mailer.lastTo(t.owner.email)).toBeUndefined();

    const local = await internalNotify(
      { db, mailer, operatorAlertEmail: 'alerts@marsa.example', deliverDemoEmail: true },
      { ...message, channels: [...message.channels], traceId: newTraceId() },
    );
    expect(local.heldDemo).toBeUndefined();
    expect(mailer.lastTo(t.owner.email)?.mail.subject).toBe('Your invitation');
  });

  it('holds the operator alert email about a tenant scheduled for deletion, not about a live one', async () => {
    const mailer = new FakeMailer();
    const alert = (tenantId: string | null) =>
      internalNotify(
        { db, mailer, operatorAlertEmail: 'alerts@marsa.example' },
        {
          tenantId,
          recipients: [{ operatorAlert: true }],
          channels: ['email'],
          kind: 'system',
          title: 'Mail sync stalled',
          traceId: newTraceId(),
        },
      );
    const live = await createTestTenant(db);
    expect((await alert(live.id)).emailed).toEqual(['alerts@marsa.example']);
    expect((await alert(null)).emailed).toEqual(['alerts@marsa.example']);

    const leaving = await createTestTenant(db);
    await rawDb(db)
      .update(schema.tenants)
      .set({ deletionScheduledAt: new Date() })
      .where(eq(schema.tenants.id, leaving.id));
    const held = await alert(leaving.id);
    expect(held.emailed).toEqual([]);
    expect(held.heldOperatorAlert).toBe(true);
  });
});
