import { formatMoney, formatNumber } from '@marsa/core/format';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { canWorkTenders } from '@marsa/core/roles';
import { canAskPartners, tenderSummary } from '@marsa/core/tender';
import { tenantsRepo, tendersRepo } from '@marsa/db';
import {
  Badge,
  Breadcrumbs,
  Button,
  EmptyState,
  Fact,
  FactsStrip,
  Progress,
  ProgressSteps,
  StatusDot,
} from '@marsa/ui';
import { Download } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import { z } from 'zod';
import { requireAppUser } from '@/lib/session';
import { AutoRefresh } from '../../../_components/auto-refresh';
import { AppScreen } from '../../_shell/screen';
import {
  LANE_VIEWS,
  STATUS,
  gapGroups,
  gapLine,
  inLaneView,
  isWorking,
  laneViewCounts,
  markupOf,
  parseLaneView,
  placeOf,
  priceText,
  stepOf,
  tenderOutline,
  tenderSteps,
  type LaneView,
} from '../_lib/view';
import {
  ConfirmAsSuggested,
  LanePrice,
  MappingReview,
  PrepareSubmissionButton,
  RetryButton,
  SendGapsButton,
  type ReviewSheet,
} from '../forms';

export const metadata: Metadata = { title: 'Tender' };

// One tender (design/screens/TenderDetail; 02 §3.12 UI): where it stands in four steps, the columns to
// confirm, pricing with live counts, then the lanes by view (the gaps grouped by why), prices edited in
// place, the gaps partners can price sent to them, the filled workbook and the cover email to approve.

const PAGE = 100;

type Lane = tendersRepo.TenderLane;

export default async function TenderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const { scope, user } = await requireAppUser(`/app/tenders/${id}`);
  const found = await tendersRepo.getTender(scope, id);
  if (!found) notFound();
  const { tender } = found;
  const [tenant, rules, all, submission] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    tendersRepo.allLanes(scope, id),
    tendersRepo.pendingSubmission(scope, id),
  ]);
  const tz = tenant.timezone;
  const state = tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
  const hasLanes = tender.status !== 'mapping_review' && tender.pricedCount + tender.gapCount > 0;
  const step = stepOf(tender.status, hasLanes);
  const lowMarkup = rules.pricing.minimumMarginPercent + 2;
  const money = (l: Lane) => ({
    sellPriceMinor: l.sellPriceMinor === null ? null : Number(l.sellPriceMinor),
    costPriceMinor: l.costPriceMinor === null ? null : Number(l.costPriceMinor),
  });
  const lanes = step >= 3 ? all.map((l) => ({ ...l, ...money(l) })) : [];
  const summary = tenderSummary(
    lanes.map((l) => ({
      source: l.source ?? 'gap',
      sellMinor: l.sellPriceMinor,
      costMinor: l.costPriceMinor,
      currency: l.currency,
      volume: l.volume,
    })),
  );
  const customer = found.customerName ? displayOrganizationName(found.customerName) : 'No customer';
  const canWork = canWorkTenders(user);
  // Costs and margins follow the money setting, as on the shipment page (02 §2.6).
  const seesMoney =
    rules.display.showFinancialsToOperations || !(user.role === 'staff' && user.department === 'operations');
  const actingAs = user.operator ? user.name : null;
  const working = isWorking(tender.status);
  const askable = lanes.filter(canAskPartners).length;
  const repeats = lanes.filter((l) => l.duplicateOfRow !== null).length;
  const views = LANE_VIEWS.filter((v) => v.key !== 'low_margin' || seesMoney);
  const view: LaneView = views.find((v) => v.key === parseLaneView(query.view))?.key ?? 'all';
  const counts = laneViewCounts(lanes, lowMarkup);
  const shown = lanes.filter((l) => inLaneView(view, l, lowMarkup));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const page = Math.min(pages - 1, Math.max(0, Math.floor(Number(query.page ?? 0)) || 0));
  const onPage = shown.slice(page * PAGE, (page + 1) * PAGE);
  const viewHref = (v: LaneView, p = 0) => {
    const q = new URLSearchParams();
    if (v !== 'all') q.set('view', v);
    if (p > 0) q.set('page', String(p));
    const s = q.toString();
    return `/app/tenders/${id}${s ? `?${s}` : ''}`;
  };
  const outline = tenderOutline(
    lanes.map((l) => ({ mode: l.mode, destinationCode: l.destinationCode, lanes: 1 })),
    tender.currency,
  );
  const validUntil = lanes
    .map((l) => l.rateValidTo)
    .filter((x): x is string => x !== null)
    .sort()[0];
  const reviewSheets: ReviewSheet[] = (state?.sheets ?? []).map((s) => {
    const suggestion = state?.suggestions.find((x) => x.sheet === s.name);
    return {
      name: s.name,
      headerRow: s.headerRow,
      headers: s.headers,
      preview: s.preview ?? [],
      top: s.top ?? [],
      rows: s.rows,
      mapping: state?.mappings.find((m) => m.sheet === s.name) ?? null,
      confidence: suggestion?.confidence ?? {},
      notes: suggestion?.notes ?? null,
    };
  });

  const gapsToClose = step >= 3 && tender.status !== 'completed' ? tender.gapCount : 0;
  const badge =
    gapsToClose > 0 ? (
      <Badge tone="warn">
        {formatNumber(gapsToClose)} {gapsToClose === 1 ? 'gap' : 'gaps'} to close
      </Badge>
    ) : (
      <Badge tone={STATUS[tender.status].tone}>{STATUS[tender.status].text}</Badge>
    );
  const sendGaps = (block?: boolean) =>
    canWork && askable > 0 ? (
      <SendGapsButton tenderId={id} lanes={askable} actingAs={actingAs} block={block} />
    ) : null;
  const sendToCustomer = (block?: boolean) =>
    canWork && tender.status === 'review' ? (
      <PrepareSubmissionButton
        tenderId={id}
        actingAs={actingAs}
        variant={block ? 'primary' : 'secondary'}
        block={block}
      />
    ) : null;
  const exportFile = (block?: boolean) =>
    tender.outputFileId ? (
      <Button
        href={`/app/tenders/${id}/output`}
        variant={block ? 'secondary' : 'primary'}
        size={block ? 'lg' : 'md'}
        block={block}
      >
        <Download size={14} strokeWidth={2} aria-hidden="true" />
        Export to Excel
      </Button>
    ) : null;

  const header = (
    <header className="stack" style={{ gap: 10 }}>
      <div className="only-desktop">
        <Breadcrumbs items={[{ label: 'Tenders', href: '/app/tenders' }, { label: customer }]} />
      </div>
      <div className="detail-head">
        <div className="stack tnd-head-main" style={{ gap: 6 }}>
          <div className="cluster" style={{ gap: 10 }}>
            <h1 className="h1 detail-title">{tender.name}</h1>
            {badge}
          </div>
          <div className="qd-meta tnd-meta">
            <span>{customer}</span>
            {outline.modes || outline.prices ? (
              <span className="c-muted">
                {[[outline.modes, outline.into].filter(Boolean).join(' '), outline.prices]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ) : null}
            {tender.deadlineAt ? (
              <span>
                Due <strong className="num tnd-due">{shortDate(tender.deadlineAt, tz)}</strong>
              </span>
            ) : null}
            {found.filename ? <span className="mono c-muted tnd-file">{found.filename}</span> : null}
          </div>
        </div>
        <div className="only-desktop">
          <div className="tnd-actions">
            {sendGaps()}
            {sendToCustomer()}
            {exportFile()}
          </div>
        </div>
      </div>
    </header>
  );

  const steps = (
    <div className="tnd-steps">
      <ProgressSteps
        label="Progress"
        steps={tenderSteps({
          status: tender.status,
          laneCount: tender.laneCount,
          pricedCount: tender.pricedCount,
          gapCount: tender.gapCount,
          hasLanes,
          submitting: submission !== null,
        })}
      />
    </div>
  );

  const stopped =
    tender.status === 'failed' ? (
      <section className="panel tnd-panel" aria-label="Stopped">
        <h2 className="h2">The Tender Analyst stopped</h2>
        <p className="tnd-text">{tender.error ?? 'Something went wrong while working on this tender.'}</p>
        {canWork ? <RetryButton tenderId={id} actingAs={actingAs} /> : null}
      </section>
    ) : null;

  const progress = working ? (
    <section className="panel tnd-panel" aria-label="Working">
      <h2 className="h2">{tender.status === 'pricing' ? 'Pricing the lanes' : 'Reading the file'}</h2>
      {tender.status === 'pricing' ? (
        <>
          <Progress
            value={tender.laneCount ? ((tender.pricedCount + tender.gapCount) / tender.laneCount) * 100 : 0}
            label="Lanes done"
          />
          <span className="meta num" role="status">
            {formatNumber(tender.pricedCount)} priced · {formatNumber(tender.gapCount)} gaps ·{' '}
            {formatNumber(tender.laneCount)} lanes
          </span>
        </>
      ) : (
        <span className="meta" role="status">
          The Tender Analyst is reading the sheets and suggesting which column is which.
        </span>
      )}
    </section>
  ) : null;

  const columnsIntro = (
    <div className="stack" style={{ gap: 2 }}>
      <h2 className="h2">Check the columns</h2>
      <span className="meta">
        {formatNumber(tender.laneCount)} lanes found. Each column&rsquo;s field is the Tender Analyst&rsquo;s
        suggestion: change what is wrong, then price.
      </span>
    </div>
  );
  const mapping =
    tender.status === 'mapping_review' && state ? (
      <section className="stack" style={{ gap: 14 }} aria-label="Columns">
        {columnsIntro}
        {canWork ? (
          <MappingReview
            tenderId={id}
            sheets={reviewSheets}
            currency={tender.currency ?? tenant.currency}
            defaultMarkup={rules.pricing.defaultMarkupPercent}
            actingAs={actingAs}
          />
        ) : (
          <EmptyState title="Waiting for the columns">
            Only the owner, managers and sales can confirm the columns.
          </EmptyState>
        )}
      </section>
    ) : null;
  const phoneMapping =
    tender.status === 'mapping_review' && state ? (
      <section className="stack" style={{ gap: 10 }} aria-label="Columns">
        {columnsIntro}
        <div className="group tnd-phone-cols">
          {reviewSheets
            .filter((s) => s.mapping)
            .map((s) => (
              <span key={s.name} className="item item-col">
                <span className="item-title">{s.name}</span>
                <span className="meta">
                  origin {s.headers[s.mapping!.columns.origin ?? -1] ?? '?'}, destination{' '}
                  {s.headers[s.mapping!.columns.destination ?? -1] ?? '?'}, prices in{' '}
                  {s.mapping!.prices.map((p) => s.headers[p.column]).join(', ')}
                </span>
              </span>
            ))}
        </div>
        <span className="meta">To change a column, open this tender on a computer.</span>
        {canWork ? (
          <ConfirmAsSuggested
            tenderId={id}
            sheets={reviewSheets}
            currency={tender.currency ?? tenant.currency}
            actingAs={actingAs}
          />
        ) : null}
      </section>
    ) : null;

  const facts =
    step >= 3 ? (
      <FactsStrip min={130} className="tnd-facts">
        <Fact label="Lanes" value={formatNumber(summary.lanes)} />
        <Fact label="Priced" value={formatNumber(summary.priced)} />
        <Fact label="Gaps" value={formatNumber(summary.gaps)} tone={summary.gaps ? 'warn' : undefined} />
        <Fact label="Asked twice" value={formatNumber(repeats)} />
        {seesMoney ? (
          <Fact
            label="Average markup"
            value={summary.averageMarkupPercent === null ? '—' : `${summary.averageMarkupPercent}%`}
          />
        ) : null}
        {seesMoney
          ? summary.annualValue.map((v) => (
              <Fact
                key={v.currency}
                label="Annual value"
                value={formatMoney(v.amountMinor, v.currency || tender.currency || tenant.currency)}
              />
            ))
          : null}
        {/* A calendar date: read at noon UTC, so no zone moves it to another day. */}
        <Fact
          label="Rates valid until"
          value={validUntil ? shortDate(new Date(`${validUntil}T12:00:00Z`), 'UTC') : '—'}
        />
      </FactsStrip>
    ) : null;

  const laneName = (l: Lane) => {
    const from = placeOf(l.originCode, l.originText);
    const to = placeOf(l.destinationCode, l.destinationText);
    const written = [from.written, to.written].filter(Boolean).map((w) => `"${w}"`);
    return {
      route: `${from.name} → ${to.name}`,
      meta: [`Row ${l.rowIndex}`, written.length ? `Written ${written.join(' → ')}` : null]
        .filter(Boolean)
        .join(' · '),
      // The row and the customer's words, as the price editor names the lane.
      label: `row ${l.rowIndex}, ${l.originText} to ${l.destinationText}`,
    };
  };
  const priceCell = (l: Lane) => {
    const prices = l.prices as Array<{ band: string | null; sellMinor: number }>;
    const text = priceText(prices, l.currency);
    return canWork && prices.length <= 1 ? (
      <LanePrice
        tenderId={id}
        laneId={l.id}
        band={0}
        text={text}
        label={laneName(l).label}
        actingAs={actingAs}
      />
    ) : (
      <span className="num">{text ?? '—'}</span>
    );
  };
  const reason = (l: Lane) => {
    if (l.source !== 'gap')
      return (
        <span className="tnd-note">{l.source === 'manual' && !l.notes ? 'Priced by hand' : l.notes}</span>
      );
    const g = gapLine(l);
    return (
      <span className="stack" style={{ gap: 1 }}>
        <StatusDot tone={g.tone}>{g.text}</StatusDot>
        {g.detail ? <span className="meta tnd-note">{g.detail}</span> : null}
      </span>
    );
  };
  const gapsView = view === 'gaps';
  const withMarkup = seesMoney && !gapsView;
  const width = 5 + (withMarkup ? 1 : 0);
  const groups = gapsView ? gapGroups(onPage) : [{ title: null, lanes: onPage }];

  const laneTable = (
    <div className="tbl-wrap panel" tabIndex={0}>
      <table className="tbl tnd-lanes" aria-label="Lanes">
        <thead>
          <tr>
            <th scope="col">Lane</th>
            <th scope="col">Equipment</th>
            <th scope="col" className="r">
              Volume / year
            </th>
            <th scope="col">{gapsView ? 'Why it’s a gap' : 'Source'}</th>
            {withMarkup ? (
              <th scope="col" className="r">
                Markup
              </th>
            ) : null}
            <th scope="col" className="r">
              {gapsView ? 'Action' : 'Price'}
            </th>
          </tr>
        </thead>
        <tbody>
          {onPage.length === 0 ? (
            <tr className="tbl-empty">
              <td colSpan={width}>
                <EmptyState title={view === 'gaps' ? 'No gaps' : 'No lane in this view'}>
                  {view === 'gaps' ? 'Every lane is priced from your rates.' : null}
                </EmptyState>
              </td>
            </tr>
          ) : null}
          {groups.map((g) => (
            <Fragment key={g.title ?? 'all'}>
              {g.title ? (
                <tr className="tnd-sub">
                  <th scope="colgroup" colSpan={width}>
                    {g.title} · {formatNumber(g.lanes.length)} {g.lanes.length === 1 ? 'lane' : 'lanes'}
                  </th>
                </tr>
              ) : null}
              {g.lanes.map((l) => {
                const name = laneName(l);
                const m = markupOf(l.sellPriceMinor, l.costPriceMinor);
                return (
                  <tr key={l.id}>
                    <td>
                      <span className="stack" style={{ gap: 1 }}>
                        <span className="tnd-lane">{name.route}</span>
                        <span className="meta">{name.meta}</span>
                      </span>
                    </td>
                    <td>{l.equipment ?? <span className="c-muted">—</span>}</td>
                    <td className="r num">{l.volume === null ? '—' : formatNumber(l.volume)}</td>
                    <td className="wrap">{reason(l)}</td>
                    {withMarkup ? (
                      <td className="r num">
                        {m === null ? (
                          <span className="c-muted">—</span>
                        ) : m < lowMarkup ? (
                          <span className="c-warn">{m}%</span>
                        ) : (
                          `${m}%`
                        )}
                      </td>
                    ) : null}
                    <td className="r">{priceCell(l)}</td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );

  const lanesSection =
    step >= 3 ? (
      <section className="stack" aria-label="Lanes by view" style={{ gap: 0 }}>
        <nav className="tabs" aria-label="Lane filter">
          {views.map((v) => {
            const on = v.key === view;
            return (
              <a
                key={v.key}
                href={viewHref(v.key)}
                className={on ? 'on' : undefined}
                aria-current={on ? 'page' : undefined}
              >
                {v.label} <span className="num">{formatNumber(counts[v.key])}</span>
              </a>
            );
          })}
        </nav>
        <div className="tnd-intro">
          <span className="tnd-intro-main">
            {gapsView
              ? 'Each gap has a reason. Lanes with no rate can go to partners; the rest need a person.'
              : view === 'low_margin'
                ? `Lanes under ${lowMarkup}% markup: your minimum margin plus two points.`
                : 'Prices come from your rate sheets; edit one and it stays when pricing runs again.'}
          </span>
          {repeats > 0 ? (
            <span className="meta">Duplicate lanes are priced once and filled in both rows.</span>
          ) : null}
        </div>
        {laneTable}
        <div className="tnd-foot">
          <span className="meta num">
            {gapsView && askable > 0
              ? `${formatNumber(askable)} can go to partners · grouped by region, the Procurement Officer asks your partners for rates`
              : shown.length > PAGE
                ? `${formatNumber(page * PAGE + 1)}–${formatNumber(Math.min(shown.length, (page + 1) * PAGE))} of ${formatNumber(shown.length)}`
                : null}
          </span>
          {pages > 1 ? (
            <nav aria-label="Pages" className="cluster" style={{ gap: 8 }}>
              {page > 0 ? (
                <Button size="sm" href={viewHref(view, page - 1)}>
                  Previous
                </Button>
              ) : null}
              {page + 1 < pages ? (
                <Button size="sm" href={viewHref(view, page + 1)}>
                  Next
                </Button>
              ) : null}
            </nav>
          ) : null}
        </div>
      </section>
    ) : null;

  const phoneGaps =
    step >= 3 ? (
      <section className="stack" aria-label="Gaps" style={{ gap: 10 }}>
        <h2 className="h2">Gaps</h2>
        {counts.gaps === 0 ? (
          <div className="group">
            <EmptyState title="No gaps">Every lane is priced from your rates.</EmptyState>
          </div>
        ) : (
          gapGroups(lanes.filter((l) => l.source === 'gap').slice(0, 50)).map((g) => (
            <div key={g.title} className="stack" style={{ gap: 6 }}>
              <span className="tnd-phone-group">
                {g.title} · {formatNumber(g.lanes.length)}
              </span>
              <div className="group">
                {g.lanes.map((l) => {
                  const name = laneName(l);
                  const why = gapLine(l);
                  return (
                    <span key={l.id} className="item item-col">
                      <span className="item-title">{name.route}</span>
                      <span className="meta">
                        {[
                          name.meta,
                          l.equipment,
                          l.volume === null ? null : `${formatNumber(l.volume)} a year`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <StatusDot tone={why.tone}>{why.text}</StatusDot>
                    </span>
                  );
                })}
              </div>
            </div>
          ))
        )}
        {counts.gaps > 50 ? (
          <span className="meta">The first 50 gaps. Open this tender on a computer for all of them.</span>
        ) : null}
      </section>
    ) : null;

  return (
    <AppScreen
      active="tenders"
      mainClassName="tight"
      desktop={
        <>
          {working ? <AutoRefresh seconds={3} /> : null}
          {header}
          {steps}
          {stopped}
          {progress}
          {mapping}
          {facts}
          {lanesSection}
        </>
      }
      mobile={{
        title: 'Tender',
        subtitle: customer,
        back: { href: '/app/tenders', label: 'Tenders' },
        body: (
          <>
            {working ? <AutoRefresh seconds={3} /> : null}
            {header}
            {steps}
            {stopped}
            {progress}
            {phoneMapping}
            {facts}
            {step >= 3 && (exportFile() || sendGaps() || sendToCustomer()) ? (
              <div className="stack" style={{ gap: 8 }}>
                {sendToCustomer(true)}
                {sendGaps(true)}
                {exportFile(true)}
              </div>
            ) : null}
            {phoneGaps}
          </>
        ),
      }}
    />
  );
}
