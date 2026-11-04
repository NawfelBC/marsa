import type { NotificationKind } from '@marsa/core/enums';
import { asSystem, authRepo, forTenant, systemContext, tenantsRepo, type Db } from '@marsa/db';
import { createNotification } from '@marsa/db/notify-store';
import type { Logger } from '@marsa/observability';
import { renderSystemEmail, type SystemEmailContent } from '../mailer/template';
import type { SystemMailer } from '../mailer/types';
import type { WhatsAppSender, WhatsAppTemplate } from '../outbound/types';

// The single module for internal sends (D4): the tenant's own users and Marsa operators only — briefs,
// reports, the owner's WhatsApp conversation, notifications, invites, password resets, operator alerts.
// Anything addressed to anyone else (a customer, carrier, partner, supplier) is refused before sending;
// external sends happen only in the approval executor.

export type InternalRecipient = { userId: string } | { operatorAlert: true };

export type InternalChannel = 'email' | 'in_app' | 'whatsapp';

export interface InternalMessage {
  /** The tenant whose users may receive this; null for operator-only messages. */
  tenantId: string | null;
  recipients: InternalRecipient[];
  channels: InternalChannel[];
  kind: NotificationKind;
  title: string;
  body?: string | null;
  link?: string | null;
  /** Email content when `channels` includes email; defaults to title/body/link. */
  email?: SystemEmailContent;
  /**
   * WhatsApp content when `channels` includes whatsapp (the owner's brief, D25): a pre-approved template,
   * or free text inside the 24-hour window the user's own message opened. A user without a WhatsApp
   * number, or a send that fails, gets the email instead.
   */
  whatsapp?: { template?: WhatsAppTemplate; text: string; key: string };
  traceId: string;
}

export interface NotifyDeps {
  db: Db;
  mailer: SystemMailer;
  /** OPERATOR_ALERT_EMAIL: the operator alert address. */
  operatorAlertEmail?: string | null;
  /** APP_URL: an email's button needs the whole address, not the app path. */
  appUrl?: string;
  /** The tenant's WhatsApp sender (Cloud API, or the simulator for the demo), when one is connected. */
  whatsappFor?: (tenantId: string, traceId: string) => Promise<WhatsAppSender | null>;
  /**
   * True only when the mailer cannot reach the internet (the fake mailer, or a local catcher such as
   * Mailpit). Otherwise a demo tenant's users, whose addresses are invented, get no email (09: nothing
   * the demo tenant does may reach a real inbox); their in-app notifications still arrive.
   */
  deliverDemoEmail?: boolean;
  log?: Logger;
}

export class InternalNotifyRefused extends Error {
  constructor(public readonly reason: string) {
    super(`internalNotify refused: ${reason}`);
    this.name = 'InternalNotifyRefused';
  }
}

interface ResolvedRecipient {
  kind: 'user' | 'operator_alert';
  userId: string | null;
  tenantId: string | null;
  email: string;
  name: string | null;
  whatsapp?: string | null;
}

async function resolveRecipient(
  deps: NotifyDeps,
  message: InternalMessage,
  recipient: unknown,
): Promise<ResolvedRecipient> {
  if (typeof recipient !== 'object' || recipient === null)
    throw new InternalNotifyRefused('recipient must be a user or the operator alert');
  if (
    'operatorAlert' in recipient &&
    (recipient as { operatorAlert: unknown }).operatorAlert === true &&
    Object.keys(recipient).length === 1
  ) {
    if (!deps.operatorAlertEmail) throw new InternalNotifyRefused('OPERATOR_ALERT_EMAIL is not configured');
    return {
      kind: 'operator_alert',
      userId: null,
      tenantId: null,
      email: deps.operatorAlertEmail,
      name: 'Marsa operator',
    };
  }
  if (
    !('userId' in recipient) ||
    Object.keys(recipient).length !== 1 ||
    typeof (recipient as { userId: unknown }).userId !== 'string'
  ) {
    throw new InternalNotifyRefused('recipients are identified by user id only, never by address');
  }
  const userId = (recipient as { userId: string }).userId;
  const user = await authRepo.findUserById(asSystem(deps.db, message.traceId), userId);
  if (!user) throw new InternalNotifyRefused(`user ${userId} does not exist`);
  if (!user.isActive) throw new InternalNotifyRefused(`user ${userId} is not active`);
  if (user.role !== 'operator' && user.tenantId !== message.tenantId) {
    throw new InternalNotifyRefused(`user ${userId} is not a user of this tenant`);
  }
  return {
    kind: 'user',
    userId: user.id,
    tenantId: user.tenantId,
    email: user.email,
    name: user.name,
    whatsapp: user.whatsappPhone,
  };
}

export interface NotifyResult {
  emailed: string[];
  notified: string[];
  /** WhatsApp messages sent, with the stored message (simulator) when there is one. */
  whatsapp?: Array<{ userId: string; externalId: string; messageId: string | null }>;
  /** Users who got the email because WhatsApp could not reach them, and why. */
  fallbacks?: Array<{ userId: string; reason: string }>;
  /** Demo tenant users whose email was held back (see `deliverDemoEmail`). */
  heldDemo?: string[];
  /** True when the operator alert email was held: the message is about a demo tenant or one being deleted. */
  heldOperatorAlert?: boolean;
}

/** Sends an internal message. Every recipient is validated before anything is sent. */
export async function internalNotify(deps: NotifyDeps, message: InternalMessage): Promise<NotifyResult> {
  if (message.recipients.length === 0) throw new InternalNotifyRefused('no recipients');
  // In-app links stay inside the app: a path, never another site.
  if (message.link != null && !/^\/(?!\/)/.test(message.link)) {
    throw new InternalNotifyRefused('notification links must be app paths');
  }
  const resolved: ResolvedRecipient[] = [];
  for (const recipient of message.recipients) resolved.push(await resolveRecipient(deps, message, recipient));

  const result: NotifyResult = { emailed: [], notified: [] };
  const tenantFlags = new Map<string, { isDemo: boolean; deleting: boolean }>();
  const flagsOf = async (tenantId: string) => {
    if (!tenantFlags.has(tenantId)) {
      const tenant = await tenantsRepo.getTenant(
        forTenant(deps.db, systemContext(tenantId, message.traceId)),
      );
      tenantFlags.set(tenantId, { isDemo: tenant.isDemo, deleting: tenant.deletionScheduledAt !== null });
    }
    return tenantFlags.get(tenantId)!;
  };
  const content = message.email ?? {
    subject: message.title,
    heading: message.title,
    paragraphs: message.body ? [message.body] : [],
    action: message.link ? { label: 'Open Marsa', url: message.link } : undefined,
  };
  const absolute = (url: string) =>
    deps.appUrl && url.startsWith('/') ? `${deps.appUrl.replace(/\/$/, '')}${url}` : url;
  const mail = renderSystemEmail(
    content.action
      ? { ...content, action: { ...content.action, url: absolute(content.action.url) } }
      : content,
  );
  for (const r of resolved) {
    if (message.channels.includes('in_app') && r.kind === 'user' && r.tenantId) {
      await createNotification(
        forTenant(deps.db, {
          tenantId: r.tenantId,
          traceId: message.traceId,
          actor: { type: 'system', userId: null, role: null },
        }),
        {
          userId: r.userId!,
          kind: message.kind,
          title: message.title,
          body: message.body ?? null,
          link: message.link ?? null,
        },
      );
      result.notified.push(r.userId!);
    }
    let emailInstead = false;
    if (message.channels.includes('whatsapp') && r.kind === 'user' && r.tenantId && message.whatsapp) {
      const reason = await sendWhatsApp(deps, message, r, result);
      if (reason) {
        (result.fallbacks ??= []).push({ userId: r.userId!, reason });
        emailInstead = true;
        deps.log?.warn({ event: 'notify.whatsapp_fallback', userId: r.userId, reason });
      }
    }
    if (message.channels.includes('email') || emailInstead) {
      if (!deps.deliverDemoEmail && r.kind === 'user' && r.tenantId && (await flagsOf(r.tenantId)).isDemo) {
        (result.heldDemo ??= []).push(r.userId!);
        deps.log?.info({ event: 'notify.demo_email_held', userId: r.userId, kind: message.kind });
        continue;
      }
      // The operator's inbox is real: a demo company, or one scheduled for deletion, is not worth an email
      // there. The operator console still shows the alert.
      if (r.kind === 'operator_alert' && message.tenantId) {
        const flags = await flagsOf(message.tenantId);
        if (flags.isDemo || flags.deleting) {
          result.heldOperatorAlert = true;
          deps.log?.info({
            event: 'notify.operator_alert_held',
            tenantId: message.tenantId,
            kind: message.kind,
          });
          continue;
        }
      }
      await deps.mailer.send({ email: r.email, name: r.name }, mail);
      result.emailed.push(r.email);
    }
  }
  deps.log?.info({
    event: 'notify.internal.sent',
    kind: message.kind,
    emails: result.emailed.length,
    notifications: result.notified.length,
  });
  return result;
}

/** One WhatsApp message to a user; the reason it could not go, or null when it went. */
async function sendWhatsApp(
  deps: NotifyDeps,
  message: InternalMessage,
  r: ResolvedRecipient,
  result: NotifyResult,
): Promise<string | null> {
  const wa = message.whatsapp!;
  if (!r.whatsapp) return 'no WhatsApp number';
  const sender = deps.whatsappFor ? await deps.whatsappFor(r.tenantId!, message.traceId) : null;
  if (!sender) return 'WhatsApp is not connected';
  const key = `${wa.key}:${r.userId}`;
  const sent = wa.template
    ? await sender.sendTemplate(r.whatsapp, wa.template, wa.text, key)
    : await sender.sendText(r.whatsapp, wa.text, key);
  if (!sent.ok) return sent.error.message;
  (result.whatsapp ??= []).push({
    userId: r.userId!,
    externalId: sent.value.externalId,
    messageId: sent.value.messageId,
  });
  return null;
}
