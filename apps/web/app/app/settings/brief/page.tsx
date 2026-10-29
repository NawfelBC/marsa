import { shortDate } from '@marsa/core/metrics';
import { canEditSettings } from '@marsa/core/roles';
import { briefsRepo, tenantsRepo, usersRepo } from '@marsa/db';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
import { BriefForm, SendTestBrief } from './forms';

export const metadata: Metadata = { title: 'Owner’s brief' };

// Settings › Owner's brief (02 §2.11 `brief`): the morning brief's schedule, recipients and channel, the
// weekly report's languages, the last brief as it was sent, and "Send me a test".

export default async function BriefSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/brief');
  const [rules, team, recent] = await Promise.all([
    tenantsRepo.getRules(scope),
    usersRepo.listUsers(scope),
    briefsRepo.recentBriefs(scope, 5),
  ]);
  const b = rules.brief;
  const last = recent.find((r) => r.sentAt && r.textRendered);
  return (
    <SettingsFrame section="brief">
      <BriefForm
        canEdit={canEditSettings(user, 'management') || user.operator !== null}
        actingAs={user.operator ? user.name : null}
        team={team
          .filter((u) => u.isActive && u.role !== 'operator')
          .map((u) => ({ id: u.id, name: u.name, reachable: Boolean(u.whatsappPhone) }))}
        values={{
          enabled: b.enabled,
          time: b.time,
          days: b.days,
          channel: b.channel,
          recipients: b.recipients,
          weeklyReportLanguages: b.weeklyReportLanguages,
          weeklyReportDay: b.weeklyReportDay,
        }}
      />
      <SettingsSection
        title="The last brief"
        meta={
          last?.sentAt
            ? `As sent on ${shortDate(new Date(`${last.forDate}T12:00:00Z`), 'UTC')}`
            : 'No brief has gone out yet.'
        }
        action={<SendTestBrief />}
      >
        {last ? (
          <pre className="set-brief" tabIndex={0} aria-label="The last brief's text">
            {last.textRendered}
          </pre>
        ) : null}
      </SettingsSection>
    </SettingsFrame>
  );
}
