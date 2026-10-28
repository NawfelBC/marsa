import { CREW, CREW_ROLE_KEYS, type Package } from '@marsa/core/crew';
import { MODE_LABEL } from '@marsa/core/crew-modes';
import { canEditSettings } from '@marsa/core/roles';
import { crewOfJob } from '@marsa/jobs';
import { coordinatorSettings } from '@marsa/crew';
import { metrics, tenantsRepo } from '@marsa/db';
import { Card, CardHeader, Chip, CrewIcon, IconTile } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { businessNow } from '@/lib/server';
import { SettingsFrame } from '../_components/frame';
import { PACKAGE_LABEL, STATUS_CHIP, crewStatus } from '../../crew/_lib/view';
import { CoordinatorForm } from './forms';

export const metadata: Metadata = { title: 'Crew settings' };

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
    <SettingsFrame
      section="crew"
      title="Crew"
      sub="Every crew member and its mode. Open one to switch it between Active, Drafts only and Paused."
    >
      <Card as="section" aria-label="Crew members">
        <CardHeader
          title="Crew members"
          subtitle={`${PACKAGE_LABEL[pkg]} · modes change on each crew member's page`}
        />
        <div className="m-tablewrap" tabIndex={0}>
          <table className="m-table st-rows">
            <caption className="m-sr">Crew members and their modes</caption>
            <thead>
              <tr>
                <th scope="col">Crew member</th>
                <th scope="col">Package</th>
                <th scope="col">Mode</th>
                <th scope="col">
                  <span className="m-sr">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {CREW_ROLE_KEYS.map((role) => {
                const row = byRole.get(role);
                const status = crewStatus(role, { package: pkg, row, attention: new Set(attention) });
                const chip = STATUS_CHIP[status];
                return (
                  <tr key={role}>
                    <td>
                      <span className="m-cluster" style={{ gap: 10, flexWrap: 'nowrap' }}>
                        <IconTile tone={status === 'not_hired' ? 'muted' : 'accent'}>
                          <CrewIcon role={role} />
                        </IconTile>
                        {CREW[role].title}
                      </span>
                    </td>
                    {/* "Core", not "Core package": the column (or the row's label) already says package. */}
                    <td data-label="Package">{PACKAGE_LABEL[CREW[role].package].replace(/ package$/, '')}</td>
                    <td>
                      {status === 'not_hired' || !row ? (
                        <Chip tone={chip.tone}>{chip.label}</Chip>
                      ) : (
                        <Chip tone={chip.tone} dot>
                          {status === 'working' ? MODE_LABEL[row.mode] : chip.label}
                        </Chip>
                      )}
                    </td>
                    <td>
                      <a
                        href={`/app/crew/${role}`}
                        style={{ fontSize: 13, fontWeight: 700 }}
                        aria-label={`Open ${CREW[role].title}`}
                      >
                        Open
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {hiredCoordinator ? (
        <Card as="section" aria-label="Operations Coordinator">
          <CardHeader title="Operations Coordinator" subtitle="How it sorts your mailboxes" />
          <CoordinatorForm
            ignoreSenders={coordinator.ignoreSenders}
            freeMailDomains={coordinator.freeMailDomains}
            canEdit={canEditSettings(user, 'operations') || user.operator !== null}
            actingAs={user.operator ? user.name : null}
          />
        </Card>
      ) : null}
    </SettingsFrame>
  );
}
