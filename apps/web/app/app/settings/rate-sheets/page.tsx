import { canEditSettings } from '@marsa/core/roles';
import { localDateString, addDays } from '@marsa/core/time';
import { filesRepo, organizationsRepo, pricingRepo, tenantsRepo } from '@marsa/db';
import { Button, ConfirmButton, StatusDot, Tabs } from '@marsa/ui';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
import { deleteTemplateAction, expireRateSheetAction } from './actions';
import { ImportWizard } from './forms';
import { RateMemoryTab } from './memory';

export const metadata: Metadata = { title: 'Rate sheets' };

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const day = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));

export default async function RateSheetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { user, scope } = await requireAppUser('/app/settings/rate-sheets');
  const sp = await searchParams;
  const canEdit = canEditSettings(user, 'sales');
  const [sheets, templates, carriers, tenant, now, emailed] = await Promise.all([
    pricingRepo.listRateSheets(scope),
    pricingRepo.listTemplates(scope),
    organizationsRepo.listOrganizations(scope, { kind: 'carrier' }),
    tenantsRepo.getTenant(scope),
    businessNow(scope),
    canEdit ? filesRepo.emailedRateSheets(scope) : Promise.resolve([]),
  ]);
  const today = localDateString(now, tenant.timezone);
  const memoryTab = sp.tab === 'memory';
  // Only an active sheet can be replaced or stopped; an old link to another one opens a plain import.
  const live = (s: (typeof sheets)[number]) => s.status === 'active' && !(s.validTo && s.validTo < today);
  const replacing = canEdit ? sheets.find((s) => s.id === sp.replace && live(s)) : undefined;
  const status = (s: (typeof sheets)[number]) => {
    if (s.status === 'expired' || (s.validTo && s.validTo < today))
      return <StatusDot tone="muted">Expired</StatusDot>;
    if (s.status === 'importing') return <StatusDot tone="info">Importing</StatusDot>;
    if (s.status === 'failed') return <StatusDot tone="crit">Failed</StatusDot>;
    if (s.validTo && s.validTo <= addDays(today, 7)) return <StatusDot tone="warn">Renew soon</StatusDot>;
    return <StatusDot tone="ok">Current</StatusDot>;
  };
  return (
    <SettingsFrame
      section="rate-sheets"
      actions={
        canEdit ? (
          <Button href="/app/settings/rate-sheets#import" size="sm">
            Import a rate sheet
          </Button>
        ) : null
      }
    >
      <Tabs
        label="Rates"
        value={memoryTab ? 'memory' : 'sheets'}
        items={[
          { id: 'sheets', label: 'Rate sheets', href: '/app/settings/rate-sheets' },
          { id: 'memory', label: 'Rate memory', href: '/app/settings/rate-sheets?tab=memory' },
        ]}
        className="rm-tabs"
      />
      {memoryTab ? (
        <RateMemoryTab
          scope={scope}
          timeZone={tenant.timezone}
          today={today}
          aiConfig={tenant.aiConfig as Record<string, unknown>}
          search={(sp.q ?? '').slice(0, 100)}
          page={Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1)}
          canEdit={canEdit}
          actingAs={user.operator ? user.name : null}
          settings={(await tenantsRepo.getRules(scope)).pricing.rateMemory}
        />
      ) : (
        <>
          <SettingsSection
            title="Uploaded sheets"
            meta={`${sheets.filter((s) => s.status === 'active').length} active. The prices the Pricing Officer quotes from. A new sheet for a carrier and mode replaces the older one from its first day.`}
          >
            {sheets.length === 0 ? (
              <p className="meta">
                No rate sheets yet. Import your carriers’ sheets so quotes are priced from them.
              </p>
            ) : (
              <div className="panel tbl-wrap" tabIndex={0} role="group" aria-label="Rate sheets list">
                <table className="tbl">
                  <caption className="sr-only">Rate sheets</caption>
                  <thead>
                    <tr>
                      <th scope="col">Sheet</th>
                      <th scope="col">Mode</th>
                      <th scope="col">Routes</th>
                      <th scope="col">Valid</th>
                      <th scope="col">Status</th>
                      {canEdit ? (
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {sheets.map((s) => (
                      <tr key={s.id}>
                        <td className="strong">
                          <span className="set-code">
                            <span>{s.name}</span>
                            <span className="meta">
                              {s.carrierName ?? 'Several carriers'}
                              {s.importErrors.length ? (
                                <>
                                  {' · '}
                                  <a
                                    href={`/app/settings/rate-sheets/${s.id}/errors`}
                                    download
                                    className="lnk"
                                  >
                                    {s.importErrors.length} rows not imported
                                  </a>
                                </>
                              ) : null}
                            </span>
                          </span>
                        </td>
                        <td>{MODE[s.mode] ?? s.mode}</td>
                        <td className="num">{s.routeCount}</td>
                        <td>
                          {s.validTo
                            ? `${s.validFrom ? day(s.validFrom) : ''} to ${day(s.validTo)}`
                            : 'No expiry'}
                        </td>
                        <td>{status(s)}</td>
                        {canEdit ? (
                          <td>
                            {live(s) ? (
                              <span className="set-row-actions">
                                <Button
                                  href={`/app/settings/rate-sheets?replace=${s.id}#import`}
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Replace ${s.name}`}
                                >
                                  Replace
                                </Button>
                                <form action={expireRateSheetAction}>
                                  <input type="hidden" name="id" value={s.id} />
                                  {user.operator ? (
                                    <input type="hidden" name="operatorConfirmed" value="true" />
                                  ) : null}
                                  <ConfirmButton
                                    variant="ghost"
                                    size="sm"
                                    aria-label={`Stop using ${s.name}`}
                                    title={`Stop using ${s.name}?`}
                                    description="The Pricing Officer stops quoting from it today. Quotes already drafted or sent keep their prices."
                                  >
                                    Stop using
                                  </ConfirmButton>
                                </form>
                              </span>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {canEdit ? null : (
              <p className="meta set-after">
                Only the owner or a sales manager can import, replace or stop a rate sheet.
              </p>
            )}
          </SettingsSection>
          {templates.length > 0 ? (
            <SettingsSection
              title="Saved column mappings"
              meta="A sheet with the same columns is mapped like this next time."
            >
              <div
                className="panel tbl-wrap"
                tabIndex={0}
                role="group"
                aria-label="Saved column mappings list"
              >
                <table className="tbl">
                  <caption className="sr-only">Saved column mappings</caption>
                  <thead>
                    <tr>
                      <th scope="col">Mapping</th>
                      <th scope="col">Carrier</th>
                      <th scope="col">Saved</th>
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {templates.map((t) => (
                      <tr key={t.id}>
                        <td className="strong">{t.name}</td>
                        <td>{t.carrierName ?? 'Several carriers'}</td>
                        <td>{day(localDateString(t.createdAt, tenant.timezone))}</td>
                        <td className="r">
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
            </SettingsSection>
          ) : null}
          {canEdit ? (
            <SettingsSection
              id="import"
              title={replacing ? `Replace ${replacing.name}` : 'Import a rate sheet'}
              meta={
                replacing
                  ? 'Import the new version. The current sheet keeps quoting until the new one starts.'
                  : 'Each column is matched to a field; check it, then import. Rows that fail are listed with their row number.'
              }
              action={
                replacing ? (
                  <Button href="/app/settings/rate-sheets" variant="ghost" size="sm">
                    Cancel
                  </Button>
                ) : undefined
              }
            >
              {/* Keyed by the link, not the sheet: once imported, the replaced sheet is no longer active
              and the result must stay on screen. */}
              <ImportWizard
                key={sp.replace ?? 'new'}
                carriers={carriers.map((c) => ({ id: c.id, name: c.name }))}
                currency={tenant.currency}
                today={today}
                actingAs={user.operator ? user.name : null}
                emailed={emailed.map((f) => ({
                  fileId: f.fileId,
                  filename: f.filename,
                  from: f.fromName ?? f.fromAddress ?? 'Email',
                  received: day(localDateString(f.createdAt, tenant.timezone)),
                }))}
                replacing={
                  replacing
                    ? {
                        id: replacing.id,
                        name: replacing.name,
                        carrierId: replacing.carrierId,
                        mode: replacing.mode,
                        currency: replacing.currency,
                      }
                    : null
                }
              />
            </SettingsSection>
          ) : null}
        </>
      )}
    </SettingsFrame>
  );
}
