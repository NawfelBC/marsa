import { PageHead } from '@marsa/ui';
import { requireAppUser } from '@/lib/session';

// Placeholder for Mission Control (built in M2 from design/screens/app-desktop/MissionControl.html).
export default async function MissionControlPlaceholder() {
  const { user } = await requireAppUser('/app');
  return (
    <PageHead
      eyebrow={user.tenantName ?? undefined}
      title={`Welcome, ${user.name.split(' ')[0]}`}
      sub="Signed in. Mission Control arrives with the next milestone."
    />
  );
}
