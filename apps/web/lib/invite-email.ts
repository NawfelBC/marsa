import 'server-only';
import { currentTraceId } from '@marsa/observability';
import { appUrl, notify } from './notify';

// The invitation email (02 §2.11 `team`), sent to the tenant's own new user through internalNotify (D4):
// from Settings › Team and from the operator console.

export async function sendInviteEmail(input: {
  userId: string;
  tenantId: string;
  name: string;
  inviterName: string;
  tenantName: string;
  rawToken: string;
}) {
  await notify({
    tenantId: input.tenantId,
    recipients: [{ userId: input.userId }],
    channels: ['email'],
    kind: 'system',
    title: `Join ${input.tenantName} on Marsa`,
    traceId: currentTraceId(),
    email: {
      subject: `${input.inviterName} invited you to Marsa`,
      heading: `Join ${input.tenantName} on Marsa`,
      paragraphs: [
        `Hi ${input.name.split(' ')[0]}, ${input.inviterName} invited you to Marsa, where your AI crew prepares drafts and your team approves them.`,
        'Choose a password to get started. The link expires in 7 days.',
      ],
      action: { label: 'Choose your password', url: appUrl(`/invite/${input.rawToken}`) },
    },
  });
}
