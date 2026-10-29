import { CREW, CREW_ROLE_KEYS, type Package } from '@marsa/core/crew';
import { MODE_LABEL } from '@marsa/core/crew-modes';
import { canEditSettings } from '@marsa/core/roles';
import { crewOfJob } from '@marsa/jobs';
import { coordinatorSettings } from '@marsa/crew';
import { metrics, tenantsRepo } from '@marsa/db';
import { CrewIcon, IconTile, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { businessNow } from '@/lib/server';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
import { PACKAGE_LABEL, STATUS, crewStatus } from '../../crew/_lib/view';
import { CoordinatorForm } from './forms';

export const metadata: Metadata = { title: 'Crew' };

export default async function CrewSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/crew');
  const now = await businessNow(scope);
  const [tenant, rows, attention, settings] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.listCrew(scope),
    metrics.crewNeedingAttention(scope, now, crewOfJob),
    tenantsRepo.crewSettings(scope, 'operations_coordinator'),
  ]);
  const pkg = tenant.package as Package;
  const byRole = new Map(rows.map((r) => [r.roleKey, r]));
  const coordinator = coordinatorSettings(settings);
  const hiredCoordinator = byRole.get('operations_coordinator')?.enabled === true;
  return (
    <SettingsFrame section="crew">
      <SettingsSection
        title="Crew members"
        meta={`${PACKAGE_LABEL[pkg]}. Open one to switch it between Active, Drafts only and Paused.`}
      >
        <div className="panel tbl-wrap" tabIndex={0} role="group" aria-label="Crew members table">
          <table className="tbl">
            <caption className="sr-only">Crew members and their modes</caption>
            <thead>
              <tr>
                <th scope="col">Crew member</th>
                <th scope="col">Package</th>
                <th scope="col">Mode</th>
                <th scope="col">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {CREW_ROLE_KEYS.map((role) => {
                const row = byRole.get(role);
                const status = crewStatus(role, { package: pkg, row, attention: new Set(attention) });
                const chip = STATUS[status];
                return (
                  <tr key={role}>
                    <td className="strong">
                      <span className="set-crew">
                        <IconTile tone={status === 'not_hired' ? 'muted' : 'accent'}>
                          <CrewIcon role={role} size={16} />
                        </IconTile>
                        {CREW[role].title}
                      </span>
                    </td>
                    {/* "Core", not "Core package": the column already says package. */}
                    <td>{PACKAGE_LABEL[CREW[role].package].replace(/ package$/, '')}</td>
                    <td>
                      <StatusDot tone={chip.tone}>
                        {status === 'working' && row ? MODE_LABEL[row.mode] : chip.label}
                      </StatusDot>
                    </td>
                    <td className="r">
                      <a href={`/app/crew/${role}`} className="lnk" aria-label={`Open ${CREW[role].title}`}>
                        Open
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SettingsSection>
      {hiredCoordinator ? (
        <CoordinatorForm
          ignoreSenders={coordinator.ignoreSenders}
          freeMailDomains={coordinator.freeMailDomains}
          canEdit={canEditSettings(user, 'operations') || user.operator !== null}
          actingAs={user.operator ? user.name : null}
        />
      ) : null}
    </SettingsFrame>
  );
}
