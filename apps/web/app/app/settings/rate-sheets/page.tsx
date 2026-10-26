import { canEditSettings } from '@marsa/core/roles';
import { localDateString, addDays } from '@marsa/core/time';
import { organizationsRepo, pricingRepo, tenantsRepo } from '@marsa/db';
import { Card, CardHeader, Chip, EmptyState, ConfirmButton } from '@marsa/ui';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { deleteTemplateAction } from './actions';
import { ImportWizard } from './forms';

export const metadata: Metadata = { title: 'Rate sheets' };

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const day = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));

export default async function RateSheetsPage() {
  const { user, scope } = await requireAppUser('/app/settings/rate-sheets');
  const [sheets, templates, carriers, tenant, now] = await Promise.all([
    pricingRepo.listRateSheets(scope),
    pricingRepo.listTemplates(scope),
    organizationsRepo.listOrganizations(scope, { kind: 'carrier' }),
    tenantsRepo.getTenant(scope),
    businessNow(scope),
  ]);
  const today = localDateString(now, tenant.timezone);
  const canEdit = canEditSettings(user, 'sales');
  const status = (s: (typeof sheets)[number]) => {
    if (s.status === 'expired' || (s.validTo && s.validTo < today)) return <Chip tone="muted">Expired</Chip>;
    if (s.status === 'importing') return <Chip tone="info">Importing</Chip>;
    if (s.status === 'failed') return <Chip tone="crit">Failed</Chip>;
    if (s.validTo && s.validTo <= addDays(today, 7)) return <Chip tone="warn">Renew soon</Chip>;
    return <Chip tone="ok">Current</Chip>;
  };
  return (
    <SettingsFrame
      section="rate-sheets"
      title="Rate sheets"
      sub="The prices the Pricing Officer quotes from. A new sheet for a carrier and mode replaces the older one from its first day."
    >
      <Card as="section" aria-label="Rate sheets">
        <CardHeader
          title="Rate sheets"
          subtitle={`${sheets.filter((s) => s.status === 'active').length} active`}
        />
        {sheets.length === 0 ? (
          <EmptyState title="No rate sheets yet">
            Import your carriers’ sheets so quotes are priced from them.
          </EmptyState>
        ) : (
          <div className="m-tablewrap" tabIndex={0}>
            <table className="m-table st-rows">
              <caption className="m-sr">Rate sheets</caption>
              <thead>
                <tr>
                  <th scope="col">Sheet</th>
                  <th scope="col">Mode</th>
                  <th scope="col">Routes</th>
                  <th scope="col">Valid</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {sheets.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className="m-stack" style={{ gap: 2 }}>
                        <span>{s.name}</span>
                        <span className="m-meta">
                          {s.carrierName ?? 'Several carriers'}
                          {s.importErrors.length ? (
                            <>
                              {' · '}
                              <a href={`/app/settings/rate-sheets/${s.id}/errors`} download>
                                {s.importErrors.length} rows not imported
                              </a>
                            </>
                          ) : null}
                        </span>
                      </span>
                    </td>
                    <td>{MODE[s.mode] ?? s.mode}</td>
                    <td className="m-num" data-label="Routes">
                      {s.routeCount}
                    </td>
                    <td>
                      {s.validTo
                        ? `${s.validFrom ? day(s.validFrom) : ''} to ${day(s.validTo)}`
                        : 'No expiry'}
                    </td>
                    <td>{status(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {templates.length > 0 ? (
        <Card as="section" aria-label="Saved column mappings">
          <CardHeader
            title="Saved column mappings"
            subtitle="A sheet with the same columns is mapped like this next time."
          />
          <div className="m-tablewrap" tabIndex={0}>
            <table className="m-table st-rows">
              <caption className="m-sr">Saved column mappings</caption>
              <thead>
                <tr>
                  <th scope="col">Mapping</th>
                  <th scope="col">Carrier</th>
                  <th scope="col">Saved</th>
                  <th scope="col">
                    <span className="m-sr">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {templates.map((t) => (
                  <tr key={t.id}>
                    <td>{t.name}</td>
                    <td>{t.carrierName ?? 'Several carriers'}</td>
                    <td>{day(localDateString(t.createdAt, tenant.timezone))}</td>
                    <td>
                      {canEdit ? (
                        <form action={deleteTemplateAction}>
                          <input type="hidden" name="id" value={t.id} />
                          {user.operator ? (
                            <input type="hidden" name="operatorConfirmed" value="true" />
                          ) : null}
                          <ConfirmButton
                            variant="ghost"
                            size="sm"
                            aria-label={`Forget the mapping ${t.name}`}
                            title={`Forget the mapping ${t.name}?`}
                            description="The next sheet in this layout has its columns matched again. Rates already imported are not affected."
                          >
                            Forget
                          </ConfirmButton>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      {canEdit ? (
        <Card as="section" aria-label="Import a rate sheet">
          <CardHeader
            title="Import a rate sheet"
            subtitle="Each column is matched to a field; check it, then import. Rows that fail are listed with their row number."
          />
          <ImportWizard
            carriers={carriers.map((c) => ({ id: c.id, name: c.name }))}
            currency={tenant.currency}
            today={today}
            actingAs={user.operator ? user.name : null}
          />
        </Card>
      ) : null}
    </SettingsFrame>
  );
}
