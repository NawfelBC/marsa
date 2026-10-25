import type { NotificationKind } from '@marsa/core/enums';
import { asSystem, authRepo, forTenant, type Db } from '@marsa/db';
import { createNotification } from '@marsa/db/notify-store';
import type { Logger } from '@marsa/observability';
import { renderSystemEmail, type SystemEmailContent } from '../mailer/template';
import type { SystemMailer } from '../mailer/types';

// The single module for internal sends (D4): the tenant's own users and Marsa operators only — briefs,
// reports, the owner's WhatsApp conversation, notifications, invites, password resets, operator alerts.
// Anything addressed to anyone else (a customer, carrier, partner, supplier) is refused before sending;
// external sends happen only in the approval executor.

export type InternalRecipient = { userId: string } | { operatorAlert: true };

export type InternalChannel = 'email' | 'in_app';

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
  traceId: string;
}

export interface NotifyDeps {
  db: Db;
  mailer: SystemMailer;
  /** OPERATOR_ALERT_EMAIL: the operator alert address. */
  operatorAlertEmail?: string | null;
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
  return { kind: 'user', userId: user.id, tenantId: user.tenantId, email: user.email, name: user.name };
}

export interface NotifyResult {
  emailed: string[];
  notified: string[];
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
  const mail = renderSystemEmail(
    message.email ?? {
      subject: message.title,
      heading: message.title,
      paragraphs: message.body ? [message.body] : [],
      action: message.link ? { label: 'Open Marsa', url: message.link } : undefined,
    },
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
    if (message.channels.includes('email')) {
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
