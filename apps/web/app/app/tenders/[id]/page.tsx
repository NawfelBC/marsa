import { formatMoney, formatNumber } from '@marsa/core/format';
import { fullDate, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { canWorkTenders } from '@marsa/core/roles';
import { tenderSummary } from '@marsa/core/tender';
import { tenantsRepo, tendersRepo } from '@marsa/db';
import {
  Breadcrumbs,
  Button,
  Card,
  Cell,
  Chip,
  DataTable,
  EmptyState,
  Field,
  FieldGrid,
  GroupedList,
  MobileCard,
  MobileSection,
  Progress,
  Stack,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireAppUser } from '@/lib/session';
import { AutoRefresh } from '../../../_components/auto-refresh';
import { AppScreen } from '../../_shell/screen';
import { STATUS, STEPS, gapText, isWorking, markupOf, priceText, stepOf } from '../_lib/view';
import {
  ConfirmAsSuggested,
  GapCount,
  LanePrice,
  MappingReview,
  PrepareSubmissionButton,
  RetryButton,
  SendGapsButton,
  type ReviewSheet,
} from '../forms';

export const metadata: Metadata = { title: 'Tender' };

// One tender (02 §3.12 UI, built in the kit): 1 the columns to confirm, 2 pricing with live counts, 3 the
// review grid (gaps, low margin, edited; prices edited in place; gaps to partners), 4 the filled file,
// its summary and the submission.

const FILTERS = [
  { value: 'all', label: 'All lanes' },
  { value: 'gaps', label: 'Gaps' },
  { value: 'low_margin', label: 'Low margin' },
  { value: 'edited', label: 'Edited' },
] as const;
const PAGE = 100;

function TenderSteps({ step }: { step: number }) {
  return (
    <ol
      aria-label="Steps"
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${STEPS.length}, minmax(0, 1fr))`,
        margin: 0,
        padding: 0,
        listStyle: 'none',
      }}
    >
      {STEPS.map((label, i) => {
        const n = i + 1;
        const state = n < step ? 'done' : n === step ? 'current' : 'pending';
        return (
          <li
            key={label}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <span
                className={`m-tl-dot${state === 'done' ? ' is-done' : state === 'current' ? ' is-now' : ''}`}
                aria-hidden="true"
              />
              {i < STEPS.length - 1 ? (
                <span
                  aria-hidden="true"
                  style={{
                    flex: 1,
                    height: 2,
                    background: state === 'done' ? 'var(--accent)' : 'var(--line-2)',
                  }}
                />
              ) : null}
            </div>
            <span
              style={{
                fontSize: 13.5,
                fontWeight: 700,
                color: state === 'current' ? 'var(--accent-text)' : undefined,
              }}
            >
              {n}. {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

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
  const [tenant, rules] = await Promise.all([tenantsRepo.getTenant(scope), tenantsRepo.getRules(scope)]);
  const { tender } = found;
  const tz = tenant.timezone;
  const filter = FILTERS.find((f) => f.value === query.filter)?.value ?? 'all';
  const page = Math.max(0, Number(query.page ?? 0) || 0);
  const state = tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
  const hasLanes = tender.laneCount > 0 && tender.status !== 'mapping_review';
  const step = stepOf(tender.status, hasLanes && tender.pricedCount + tender.gapCount > 0);
  const lowMarkup = rules.pricing.minimumMarginPercent + 2;
  const grid =
    step >= 3
      ? await tendersRepo.lanesOf(scope, id, {
          filter,
          lowMarkupPercent: lowMarkup,
          limit: PAGE,
          offset: page * PAGE,
        })
      : { rows: [], total: 0 };
  const all = step >= 3 ? await tendersRepo.allLanes(scope, id) : [];
  const summary = tenderSummary(
    all.map((l) => ({
      source: l.source ?? 'gap',
      sellMinor: l.sellPriceMinor === null ? null : Number(l.sellPriceMinor),
      costMinor: l.costPriceMinor === null ? null : Number(l.costPriceMinor),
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
  const status = STATUS[tender.status];
  const working = isWorking(tender.status);
  const askable = all.filter(
    (l) =>
      l.source === 'gap' &&
      (l.gapReason === 'no_rate' || l.gapReason === 'expired_rate') &&
      l.duplicateOfRow === null &&
      !(l.notes ?? '').startsWith('Asked partners'),
  ).length;
  const subline = [
    customer,
    found.filename,
    tender.deadlineAt ? `due ${shortDate(tender.deadlineAt, tz)}` : null,
  ].filter(Boolean) as string[];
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
  const filterHref = (f: string) => `/app/tenders/${id}${f === 'all' ? '' : `?filter=${f}`}`;
  const download = tender.outputFileId ? (
    <Button href={`/app/tenders/${id}/output`} variant="secondary" size="lg">
      Download the filled file
    </Button>
  ) : null;

  const stopped =
    tender.status === 'failed' ? (
      <Card as="section" aria-label="Stopped">
        <Stack gap={10}>
          <h2 className="m-h2">The Tender Analyst stopped</h2>
          <p style={{ margin: 0 }}>{tender.error ?? 'Something went wrong while working on this tender.'}</p>
          {canWork ? <RetryButton tenderId={id} actingAs={actingAs} /> : null}
        </Stack>
      </Card>
    ) : null;

  const progress = working ? (
    <Card as="section" aria-label="Progress">
      <Stack gap={10}>
        <h2 className="m-h2">{tender.status === 'pricing' ? 'Pricing the lanes' : 'Reading the file'}</h2>
        {tender.status === 'pricing' ? (
          <>
            <Progress
              value={tender.laneCount ? ((tender.pricedCount + tender.gapCount) / tender.laneCount) * 100 : 0}
              label="Lanes done"
            />
            <span className="m-meta" role="status">
              {formatNumber(tender.pricedCount)} priced · {formatNumber(tender.gapCount)} gaps ·{' '}
              {formatNumber(tender.laneCount)} lanes
            </span>
          </>
        ) : (
          <span className="m-meta" role="status">
            The Tender Analyst is reading the sheets and suggesting which column is which.
          </span>
        )}
      </Stack>
    </Card>
  ) : null;

  const mapping =
    tender.status === 'mapping_review' && state ? (
      <Card as="section" aria-label="Columns">
        <Stack gap={12}>
          <h2 className="m-h2">Check the columns</h2>
          <p className="m-meta" style={{ margin: 0 }}>
            {formatNumber(tender.laneCount)} lanes found. Each column&rsquo;s field is the Tender
            Analyst&rsquo;s suggestion: change what is wrong, then price.
          </p>
          {canWork ? (
            <MappingReview
              tenderId={id}
              sheets={reviewSheets}
              currency={tender.currency ?? tenant.currency}
              defaultMarkup={rules.pricing.defaultMarkupPercent}
              actingAs={actingAs}
            />
          ) : (
            <EmptyState>Only the owner, managers and sales can confirm the columns.</EmptyState>
          )}
        </Stack>
      </Card>
    ) : null;

  const totals =
    step >= 3 ? (
      <Card as="section" aria-label="Summary">
        <Stack gap={12}>
          <div className="m-cluster" style={{ gap: 10, justifyContent: 'space-between' }}>
            <h2 className="m-h2">
              {formatNumber(summary.priced)} of {formatNumber(summary.lanes)} lanes priced
            </h2>
            <GapCount gaps={summary.gaps} />
          </div>
          <FieldGrid>
            {seesMoney ? (
              <Field
                label="Average markup"
                value={summary.averageMarkupPercent === null ? '—' : `${summary.averageMarkupPercent}%`}
              />
            ) : null}
            {summary.annualValue.map((v) => (
              <Field
                key={v.currency}
                label="Annual value"
                value={formatMoney(v.amountMinor, v.currency || tenant.currency)}
              />
            ))}
            <Field label="Prices in" value={tender.currency ?? tenant.currency} />
            <Field
              label="Valid until"
              value={(() => {
                const v = all
                  .map((l) => l.rateValidTo)
                  .filter((x): x is string => x !== null)
                  .sort()[0];
                return v ? fullDate(v) : '—';
              })()}
            />
          </FieldGrid>
          {canWork ? (
            <div className="m-cluster" style={{ gap: 10, flexWrap: 'wrap' }}>
              {askable > 0 ? <SendGapsButton tenderId={id} gaps={askable} actingAs={actingAs} /> : null}
              {tender.status === 'review' ? (
                <PrepareSubmissionButton tenderId={id} actingAs={actingAs} />
              ) : null}
            </div>
          ) : null}
        </Stack>
      </Card>
    ) : null;

  const laneLabel = (l: (typeof grid.rows)[number]) =>
    `row ${l.rowIndex}, ${l.originText} to ${l.destinationText}`;
  const lanesTable =
    step >= 3 ? (
      <Card padded={false} className="m-pad" as="section" aria-label="Lanes">
        <Stack gap={10}>
          <nav aria-label="Filter lanes" className="m-cluster" style={{ gap: 8 }}>
            {FILTERS.map((f) => (
              <a
                key={f.value}
                href={filterHref(f.value)}
                aria-current={f.value === filter ? 'page' : undefined}
                style={{ textDecoration: 'none' }}
              >
                <Chip tone={f.value === filter ? 'accent' : 'muted'} style={{ padding: '8px 12px' }}>
                  {f.label}
                </Chip>
              </a>
            ))}
          </nav>
          <DataTable
            caption="Lanes"
            rows={grid.rows}
            rowKey={(l) => l.id}
            empty={<EmptyState>No lane in this view.</EmptyState>}
            columns={[
              { key: 'row', header: 'Row', render: (l) => <span className="m-mono">{l.rowIndex}</span> },
              {
                key: 'lane',
                header: 'Lane',
                render: (l) => (
                  <span className="m-stack" style={{ gap: 2 }}>
                    <span>
                      {l.originText} → {l.destinationText}
                    </span>
                    <span className="m-meta" style={{ fontSize: 12 }}>
                      {[l.originCode, l.destinationCode].filter(Boolean).join(' → ') || 'Places not found'}
                      {l.equipment ? ` · ${l.equipment}` : ''}
                      {l.volume !== null ? ` · ${formatNumber(l.volume)}/yr` : ''}
                    </span>
                  </span>
                ),
              },
              {
                key: 'price',
                header: 'Price',
                align: 'right',
                render: (l) => {
                  const prices = l.prices as Array<{ band: string | null; sellMinor: number }>;
                  const text = priceText(prices, l.currency);
                  return canWork && prices.length <= 1 ? (
                    <LanePrice
                      tenderId={id}
                      laneId={l.id}
                      band={0}
                      text={text}
                      label={laneLabel(l)}
                      actingAs={actingAs}
                    />
                  ) : (
                    <span className="m-num">{text ?? '—'}</span>
                  );
                },
              },
              ...(seesMoney
                ? [
                    {
                      key: 'markup',
                      header: 'Markup',
                      align: 'right' as const,
                      render: (l: (typeof grid.rows)[number]) => {
                        const m = markupOf(
                          l.sellPriceMinor === null ? null : Number(l.sellPriceMinor),
                          l.costPriceMinor === null ? null : Number(l.costPriceMinor),
                        );
                        return m === null ? '—' : m < lowMarkup ? <Chip tone="warn">{m}%</Chip> : `${m}%`;
                      },
                    },
                  ]
                : []),
              {
                key: 'status',
                header: 'Notes',
                render: (l) =>
                  l.source === 'gap' ? (
                    <span className="m-stack" style={{ gap: 2 }}>
                      <Chip tone="warn">{gapText(l.gapReason)}</Chip>
                      {l.notes && l.notes !== gapText(l.gapReason) ? (
                        <span className="m-meta" style={{ fontSize: 12 }}>
                          {l.notes}
                        </span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="m-meta" style={{ fontSize: 12.5 }}>
                      {l.notes}
                    </span>
                  ),
              },
            ]}
          />
          {grid.total > PAGE ? (
            <nav aria-label="Pages" className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
              {page > 0 ? (
                <a href={`${filterHref(filter)}${filter === 'all' ? '?' : '&'}page=${page - 1}`}>Previous</a>
              ) : null}
              <span className="m-meta">
                {page * PAGE + 1}–{Math.min(grid.total, (page + 1) * PAGE)} of {formatNumber(grid.total)}
              </span>
              {(page + 1) * PAGE < grid.total ? (
                <a href={`${filterHref(filter)}${filter === 'all' ? '?' : '&'}page=${page + 1}`}>Next</a>
              ) : null}
            </nav>
          ) : null}
        </Stack>
      </Card>
    ) : null;

  const header = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Breadcrumbs items={[{ label: 'Tenders', href: '/app/tenders' }, { label: tender.name }]} />
      <div className="m-head" style={{ alignItems: 'flex-end' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <h1 className="m-h1">{tender.name}</h1>
            <Chip tone={status.tone}>{status.text}</Chip>
          </div>
          <p className="m-sub">{subline.join(' · ')}</p>
        </div>
        {download}
      </div>
    </div>
  );

  return (
    <AppScreen
      active="tenders"
      desktop={
        <>
          {working ? <AutoRefresh seconds={3} /> : null}
          {header}
          <Card as="section" aria-label="Where it stands">
            <TenderSteps step={step} />
          </Card>
          {stopped}
          {progress}
          {mapping}
          {totals}
          {lanesTable}
        </>
      }
      mobile={{
        title: 'Tender',
        subtitle: customer,
        back: { href: '/app/tenders', label: 'Tenders' },
        body: (
          <>
            {working ? <AutoRefresh seconds={3} /> : null}
            <MobileCard glow>
              <Stack gap={6}>
                <h1 className="m-h2" style={{ margin: 0, fontSize: 20 }}>
                  {tender.name}
                </h1>
                <span className="m-desc">{subline.join(' · ')}</span>
                <span>
                  <Chip tone={status.tone}>{status.text}</Chip>
                </span>
              </Stack>
            </MobileCard>
            {stopped}
            {progress}
            {tender.status === 'mapping_review' && state ? (
              <MobileSection title="Columns">
                <MobileCard>
                  <Stack gap={8}>
                    {reviewSheets
                      .filter((s) => s.mapping)
                      .map((s) => (
                        <span key={s.name} className="m-desc">
                          {s.name}: origin {s.headers[s.mapping!.columns.origin ?? -1] ?? '?'}, destination{' '}
                          {s.headers[s.mapping!.columns.destination ?? -1] ?? '?'}, prices in{' '}
                          {s.mapping!.prices.map((p) => s.headers[p.column]).join(', ')}
                        </span>
                      ))}
                    <span className="m-desc">To change a column, open this tender on a computer.</span>
                    {canWork ? (
                      <ConfirmAsSuggested
                        tenderId={id}
                        sheets={reviewSheets}
                        currency={tender.currency ?? tenant.currency}
                        actingAs={actingAs}
                      />
                    ) : null}
                  </Stack>
                </MobileCard>
              </MobileSection>
            ) : null}
            {step >= 3 ? (
              <>
                <MobileSection
                  title={`${formatNumber(summary.priced)} of ${formatNumber(summary.lanes)} priced`}
                >
                  <MobileCard>
                    <Stack gap={10}>
                      <span>
                        <GapCount gaps={summary.gaps} />
                      </span>
                      {seesMoney ? (
                        <span className="m-desc">
                          Average markup{' '}
                          {summary.averageMarkupPercent === null ? '—' : `${summary.averageMarkupPercent}%`}
                        </span>
                      ) : null}
                      {tender.outputFileId ? (
                        <Button href={`/app/tenders/${id}/output`} variant="secondary" size="lg" block>
                          Download the filled file
                        </Button>
                      ) : null}
                      {canWork && askable > 0 ? (
                        <SendGapsButton tenderId={id} gaps={askable} actingAs={actingAs} block />
                      ) : null}
                      {canWork && tender.status === 'review' ? (
                        <PrepareSubmissionButton tenderId={id} actingAs={actingAs} block />
                      ) : null}
                    </Stack>
                  </MobileCard>
                </MobileSection>
                <MobileSection title="Gaps">
                  {all.filter((l) => l.source === 'gap').length === 0 ? (
                    <EmptyState>Every lane is priced.</EmptyState>
                  ) : (
                    <GroupedList label="Gaps">
                      {all
                        .filter((l) => l.source === 'gap')
                        .slice(0, 50)
                        .map((l) => (
                          <Cell
                            key={l.id}
                            title={`${l.originText} → ${l.destinationText}`}
                            desc={`Row ${l.rowIndex}${l.equipment ? ` · ${l.equipment}` : ''} · ${gapText(l.gapReason)}`}
                          />
                        ))}
                    </GroupedList>
                  )}
                </MobileSection>
              </>
            ) : null}
          </>
        ),
      }}
    />
  );
}
