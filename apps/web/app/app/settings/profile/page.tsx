import { ROLE_LABELS } from '@marsa/core/roles';
import { usersRepo } from '@marsa/db';
import { Button } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection, ValueRow } from '../_components/rows';
import { ProfileForm } from './forms';

export const metadata: Metadata = { title: 'Your profile' };

// Your profile (02 §2.3, the avatar menu): your own details, and what only the owner changes (role,
// department, approval limit) shown for reference.

export default async function ProfilePage() {
  const { user, scope } = await requireAppUser('/app/settings/profile');
  const me = await usersRepo.getUser(scope, user.id);
  return (
    <SettingsFrame section="profile">
      <ProfileForm
        canEdit={!user.operator}
        values={{
          name: me?.name ?? user.name,
          title: me?.title ?? '',
          salutation: me?.salutation ?? '',
          whatsappPhone: me?.whatsappPhone ?? '',
        }}
      />
      <SettingsSection
        title="Access"
        meta={`${user.email} · ${user.tenantName ?? ''}. Your role and limits are set by the owner in Team.`}
      >
        <ValueRow label="Role">{ROLE_LABELS[user.role]}</ValueRow>
        <ValueRow label="Department">{me?.department ?? 'All'}</ValueRow>
        <ValueRow label="Password" help="We email you a link to set a new one">
          <Button href={`/login/forgot?email=${encodeURIComponent(user.email)}`} size="sm">
            Change your password
          </Button>
        </ValueRow>
      </SettingsSection>
    </SettingsFrame>
  );
}
