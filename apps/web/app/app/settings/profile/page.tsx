import { ROLE_LABELS } from '@marsa/core/roles';
import { usersRepo } from '@marsa/db';
import { Button, Card, CardHeader, Field, FieldGrid, PageHead, Stack } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { ProfileForm } from './forms';

export const metadata: Metadata = { title: 'Your profile' };

// Your profile (02 §2.3, the avatar menu): your own details, and what only the owner changes (role,
// department, approval limit) shown for reference.

export default async function ProfilePage() {
  const { user, scope } = await requireAppUser('/app/settings/profile');
  const me = await usersRepo.getUser(scope, user.id);
  const content = (
    <Stack gap={16}>
      <PageHead eyebrow="Account" title="Your profile" sub={`${user.email} · ${user.tenantName ?? ''}`} />
      <Card as="section" aria-label="Your details">
        <CardHeader
          title="Your details"
          subtitle="How you appear to your team and how the crew reaches you."
        />
        <ProfileForm
          canEdit={!user.operator}
          values={{
            name: me?.name ?? user.name,
            title: me?.title ?? '',
            salutation: me?.salutation ?? '',
            whatsappPhone: me?.whatsappPhone ?? '',
          }}
        />
      </Card>
      <Card as="section" aria-label="Access">
        <Stack gap={12}>
          <CardHeader
            title="Access"
            subtitle="Your role and limits are set by the owner in Team and access."
          />
          <FieldGrid>
            <Field label="Role" value={ROLE_LABELS[user.role]} />
            <Field label="Department" value={me?.department ?? 'All'} />
          </FieldGrid>
          <Button href={`/login/forgot?email=${encodeURIComponent(user.email)}`} variant="secondary">
            Change your password
          </Button>
        </Stack>
      </Card>
    </Stack>
  );
  return (
    <AppScreen
      active={null}
      shared={content}
      mobile={{ title: 'Your profile', back: { href: '/app/more', label: 'More' } }}
    />
  );
}
