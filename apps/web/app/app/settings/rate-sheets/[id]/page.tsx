import { formatNumber } from '@marsa/core/format';
import { locodesNamed, rateInWords } from '@marsa/core/freight';
import { locodeName } from '@marsa/core/locodes';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { localDateString } from '@marsa/core/time';
import { organizationsRepo, pricingRepo, tenantsRepo } from '@marsa/db';
import { Button, DesktopOnly, MobileList, MobileListItem, MobileOnly, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../../_components/frame';
import { SettingsSection, ValueRow } from '../../_components/rows';
import { day, MODE, sheetStatus, validityText } from '../_lib/status';

export const metadata: Metadata = { title: 'Rate sheet' };

// One rate sheet as imported (no mockup: the Settings layout and the kit's table, as Rate memory): what it
// is, then every lane with its price, weight breaks, minimum and surcharges, so the owner can check the
// prices the Pricing Officer quotes from against the carrier's own file. Search by place, carrier or code.

const PAGE = 50;
const LIST = '/app/settings/rate-sheets';

const place = (code: string) => locodeName(code) ?? code;
const capitalise = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** "BAF USD 120.00/container · FSC …": a line may wrap between items, never inside one. */
const whole = (t: string | null) =>
  t === null
    ? null
    : t
        .split(' · ')
        .map((item) => item.replaceAll(' ', '\u00a0'))
        .join(' · ');

export default async function RateSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { scope } = await requireAppUser(`${LIST}/${id}`);
  const sp = await searchParams;
  const search = (sp.q ?? '').trim().slice(0, 100);
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);
  const sheet = await pricingRepo.getRateSheet(scope, id);
  if (!sheet) notFound();
  const [tenant, now, carrier, { rows, total }] = await Promise.all([
    tenantsRepo.getTenant(scope),
    businessNow(scope),
    sheet.carrierId ? organizationsRepo.getOrganization(scope, sheet.carrierId) : null,
    pricingRepo.sheetRates(scope, sheet.id, {
      search,
      placeCodes: locodesNamed(search),
      limit: PAGE,
      offset: (page - 1) * PAGE,
    }),
  ]);
  const tz = tenant.timezone;
  const today = localDateString(now, tz);
  const status = sheetStatus(sheet, today);
  const carrierName = carrier ? displayOrganizationName(carrier.name) : null;
  const errors = sheet.importErrors;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const pageHref = (n: number) =>
    `?${new URLSearchParams({ ...(search ? { q: search } : {}), page: String(n) })}`;
  // A sheet from one carrier names it once above; a sheet of several names it on each row.
  const showCarrier = !carrierName;

  const view = rows.map((r) => {
    const words = rateInWords(r);
    const validity =
      r.validFrom === sheet.validFrom && r.validTo === sheet.validTo
        ? null
        : `${day(r.validFrom)} to ${day(r.validTo)}`;
    return {
      ...r,
      price: words.price,
      breaks: whole(words.breaks),
      minimum: whole(words.minimum),
      surcharges: whole(words.surcharges),
      lane: `${place(r.originCode)} → ${place(r.destinationCode)}`,
      codes: `${r.originCode} → ${r.destinationCode}`,
      // The routing usually names the transit point already ("via Istanbul"); said once.
      via: r.viaCode && !r.routing ? `via ${place(r.viaCode)}` : null,
      carrier: r.carrierName ? displayOrganizationName(r.carrierName) : '—',
      service: capitalise(
        [r.service !== 'direct' ? r.service : null, r.routing].filter(Boolean).join(' · ') || 'direct',
      ),
      transit: r.transitDays === null ? '—' : `${r.transitDays} ${r.transitDays === 1 ? 'day' : 'days'}`,
      validity,
    };
  });

  return (
    <SettingsFrame section="rate-sheets" parent={{ href: LIST, label: 'Rate sheets' }} title={sheet.name}>
      <SettingsSection
        title={sheet.name}
        meta={[carrierName ?? 'Several carriers', MODE[sheet.mode] ?? sheet.mode].join(' · ')}
      >
        <ValueRow label="Status">
          <StatusDot tone={status.tone}>{status.text}</StatusDot>
        </ValueRow>
        <ValueRow label="Valid">{validityText(sheet)}</ValueRow>
        <ValueRow label="Currency">{sheet.currency}</ValueRow>
        <ValueRow label="Rates">
          <span className="num">
            {formatNumber(sheet.rowCount)} {sheet.rowCount === 1 ? 'rate' : 'rates'} on{' '}
            {formatNumber(sheet.routeCount)} {sheet.routeCount === 1 ? 'route' : 'routes'}
          </span>
        </ValueRow>
        <ValueRow label="Imported">
          {shortDate(sheet.createdAt, tz)}, {clockTime(sheet.createdAt, tz)}
        </ValueRow>
        {sheet.fileId ? (
          <ValueRow label="File">
            <a href={`/api/files/${sheet.fileId}`} className="lnk">
              The carrier’s file
            </a>
          </ValueRow>
        ) : null}
        {errors.length ? (
          <ValueRow label="Not imported">
            <a href={`${LIST}/${sheet.id}/errors`} download className="lnk">
              {formatNumber(errors.length)} {errors.length === 1 ? 'row' : 'rows'}, as a CSV to fix
            </a>
          </ValueRow>
        ) : null}
      </SettingsSection>

      <SettingsSection
        title="Rates"
        meta="As imported: the Pricing Officer quotes from these, adding local charges and the margin rule."
      >
        <form method="get" className="rm-search" role="search">
          <label className="sr-only" htmlFor="rs-q">
            Search this sheet
          </label>
          <input
            id="rs-q"
            className="inp"
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Place, carrier or code"
          />
          <Button type="submit" variant="secondary" size="sm">
            Search
          </Button>
        </form>
        {view.length === 0 ? (
          <p className="meta">
            {search
              ? `Nothing on this sheet matches “${search}”.`
              : sheet.status === 'importing'
                ? 'It is being imported. Its rates show here once it is done.'
                : 'No rates on this sheet.'}
          </p>
        ) : (
          <>
            <DesktopOnly>
              <div className="panel tbl-wrap" tabIndex={0} role="group" aria-label="Rates on this sheet">
                <table className="tbl">
                  <caption className="sr-only">Rates on {sheet.name}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Route</th>
                      <th scope="col">{showCarrier ? 'Carrier' : 'Service'}</th>
                      <th scope="col" className="r">
                        Price
                      </th>
                      <th scope="col">Surcharges</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.map((r) => (
                      <tr key={r.id}>
                        <td className="strong">
                          <span className="set-code">
                            <span>{r.lane}</span>
                            <span className="meta">
                              <span className="mono">{r.codes}</span>
                              {r.via ? ` · ${r.via}` : ''}
                              {r.validity ? ` · ${r.validity}` : ''}
                            </span>
                          </span>
                        </td>
                        {/* Service and transit under the carrier, so the six facts fit the panel. */}
                        <td className="wrap rs-service">
                          <span className="set-code">
                            <span>{showCarrier ? r.carrier : r.service}</span>
                            <span className="meta">
                              {[showCarrier ? r.service : null, r.transit !== '—' ? r.transit : null]
                                .filter(Boolean)
                                .join(' · ') || '—'}
                            </span>
                          </span>
                        </td>
                        <td className="r wrap rs-price">
                          <span className="set-code">
                            <span className="num">{r.price}</span>
                            {r.breaks || r.minimum ? (
                              <span className="meta num">
                                {[r.breaks, r.minimum].filter(Boolean).join(' · ')}
                              </span>
                            ) : null}
                          </span>
                        </td>
                        <td className="meta wrap rs-surcharges">{r.surcharges ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </DesktopOnly>
            <MobileOnly>
              <MobileList>
                {view.map((r) => (
                  <MobileListItem
                    key={r.id}
                    tall
                    title={r.lane}
                    aside={r.price}
                    meta={[
                      showCarrier ? r.carrier : null,
                      r.service,
                      r.transit !== '—' ? r.transit : null,
                      r.breaks,
                      r.minimum,
                      r.surcharges,
                      r.validity,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                ))}
              </MobileList>
            </MobileOnly>
            <nav className="rm-pages meta" aria-label="Pages">
              {page > 1 ? (
                <a className="lnk" href={pageHref(page - 1)}>
                  Previous
                </a>
              ) : null}
              <span>
                {pages > 1 ? `Page ${page} of ${pages} · ` : ''}
                {formatNumber(total)} {total === 1 ? 'rate' : 'rates'}
                {search ? ` matching “${search}”` : ''}
              </span>
              {page < pages ? (
                <a className="lnk" href={pageHref(page + 1)}>
                  Next
                </a>
              ) : null}
            </nav>
          </>
        )}
      </SettingsSection>
    </SettingsFrame>
  );
}
