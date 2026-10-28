import { formatMoney, formatNumber, formatPercent } from '@marsa/core/format';
import { traceShortCode, newTraceId } from '@marsa/core/trace';
import {
  AppPage,
  Avatar,
  Bell,
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  Cell,
  CheckLine,
  Chip,
  CircleCheck,
  Cluster,
  CrewIcon,
  DataTable,
  Divider,
  Dot,
  Ellipsis,
  EmptyState,
  ErrorState,
  Evidence,
  Eyebrow,
  Field,
  FieldGrid,
  FilterChips,
  GlobalSearch,
  Grid,
  GroupedList,
  H1,
  H2,
  H3,
  House,
  Icon,
  IconButton,
  IconTile,
  Inbox,
  Inset,
  Input,
  InputWithSuffix,
  KeyValue,
  Label,
  ListRow,
  LoadingRows,
  MobileBody,
  MobileCard,
  MobileHello,
  MobileIconButton,
  MobileList,
  MobileListItem,
  MobileSection,
  MobileShell,
  MobileStat,
  MobileTopBar,
  Mono,
  NotificationsButton,
  Num,
  Package,
  PageHead,
  PillNav,
  Plus,
  Progress,
  Receipt,
  Search,
  SearchInput,
  Segmented,
  Select,
  SettingsButton,
  Skeleton,
  Stack,
  Stat,
  StatGrid,
  StickyActionBar,
  Sub,
  Switch,
  TAB_ICON_PROPS,
  TabBar,
  Tabs,
  Textarea,
  Timeline,
  TopBar,
  TriangleAlert,
  VisuallyHidden,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { devToolsEnabled } from '@/lib/dev-tools';
import { env } from '@/lib/env';
import { DialogDemo, FileDropDemo, SegmentedDemo, SwitchDemo, TabsDemo, ToastDemo } from './interactive';

// Developer catalogue of every packages/ui component in all variants (M0). Never available in demo or
// production. Sample values are illustrative and go through the same formatting helpers as the app.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'UI kit', robots: { index: false } };

const TOKENS = [
  'bg',
  'surface',
  'surface-2',
  'surface-3',
  'line',
  'line-2',
  'text',
  'text-2',
  'muted',
  'faint',
  'accent',
  'accent-text',
  'accent-tint',
  'accent-line',
  'on-accent',
  'warn',
  'warn-tint',
  'crit',
  'crit-tint',
  'ok',
  'ok-tint',
  'info',
  'info-tint',
];
const TONES = ['accent', 'warn', 'crit', 'ok', 'info', 'muted'] as const;

interface SampleShipment {
  ref: string;
  customer: string;
  mode: string;
  route: string;
  keyDate: string;
  docs: string;
  status: ReactNode;
  handledBy: string;
}

const SHIPMENTS: SampleShipment[] = [
  {
    ref: 'KCS-10318',
    customer: 'Al Noor Trading',
    mode: 'Sea · FCL',
    route: 'Ningbo → Jebel Ali',
    keyDate: 'ETA 29 Oct',
    docs: '5 / 7',
    status: (
      <Chip tone="crit" dot>
        Invoice missing
      </Chip>
    ),
    handledBy: 'Shipment Controller',
  },
  {
    ref: 'KCS-10342',
    customer: 'Gulf Steel Works',
    mode: 'Sea · FCL',
    route: 'Jebel Ali → Mundra',
    keyDate: 'ETD 30 Oct',
    docs: '6 / 6',
    status: (
      <Chip tone="warn" dot>
        Mismatch
      </Chip>
    ),
    handledBy: 'Documentation Officer',
  },
  {
    ref: 'KCS-10322',
    customer: 'Al Noor Trading',
    mode: 'Sea · LCL',
    route: 'Jebel Ali → Mombasa',
    keyDate: 'ETD 31 Oct',
    docs: '5 / 6',
    status: (
      <Chip tone="info" dot>
        Booking confirmed
      </Chip>
    ),
    handledBy: 'Operations Coordinator',
  },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card as="section" aria-labelledby={id}>
      <Stack gap={16}>
        <h2 className="m-h2" id={id}>
          {title}
        </h2>
        {children}
      </Stack>
    </Card>
  );
}

function Variant({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={8}>
      <span className="m-field-label">{label}</span>
      {children}
    </Stack>
  );
}

function PhoneFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure
      aria-label={label}
      style={{
        margin: 0,
        width: '100%',
        maxWidth: 390,
        height: 760,
        overflowY: 'auto',
        overflowX: 'hidden',
        border: '1px solid var(--line-2)',
        borderRadius: 28,
        background: 'var(--bg)',
      }}
    >
      {children}
    </figure>
  );
}

export default function KitPage() {
  if (!devToolsEnabled(env().APP_ENV)) notFound();

  const traceCode = traceShortCode(newTraceId());

  return (
    <AppPage>
      <TopBar
        nav={
          <PillNav
            items={[
              { label: 'Mission Control', href: '#frame', active: true },
              { label: 'Approvals', href: '#rows', count: 7, countLabel: '7 approvals pending' },
              { label: 'Shipments', href: '#table' },
              { label: 'Quotes', href: '#forms' },
              { label: 'Invoices', href: '#status' },
              { label: 'Crew', href: '#tiles' },
              { label: 'Reports', href: '#data' },
            ]}
          />
        }
        tools={
          <>
            <GlobalSearch />
            <NotificationsButton unread />
            <SettingsButton href="#forms" />
            <Avatar initials="FR" name="Faisal Rahman" />
          </>
        }
      />

      <main className="m-stack" style={{ gap: 24 }}>
        <PageHead
          eyebrow="Developer · packages/ui"
          title="Marsa UI kit"
          sub="Every component in every variant, rendered with the kit classes. Compare with design/screens."
          actions={
            <>
              <Chip tone="ok" dot>
                All 8 crew members working
              </Chip>
              <Button variant="primary" size="lg" href="#rows">
                Review 7 approvals
              </Button>
            </>
          }
        />

        <Section id="tokens" title="Colour tokens">
          <Grid min={130} gap={10}>
            {TOKENS.map((token) => (
              <Stack key={token} gap={6}>
                <span
                  style={{
                    height: 44,
                    borderRadius: 12,
                    background: `var(--${token})`,
                    border: '1px solid var(--line-2)',
                  }}
                />
                <Mono>--{token}</Mono>
              </Stack>
            ))}
          </Grid>
        </Section>

        <Section id="type" title="Typography">
          <Stack gap={10}>
            <Eyebrow>Tuesday, 27 October · Kanzara Cargo Services</Eyebrow>
            <H1>Good morning, Faisal</H1>
            <H2>Waiting for your decision</H2>
            <H3>Crew output today</H3>
            <Sub>Your crew handled 571 tasks since 07:00. Seven need your decision.</Sub>
            <span className="m-meta">Pricing Officer · 4 min ago</span>
            <span className="m-desc">Al Majid Trading · 2 options · best {formatMoney(581600, 'AED')}</span>
            <span>
              <Num style={{ fontSize: 60, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1 }}>
                {formatNumber(571)}
              </Num>
            </span>
            <span>
              Container <Mono>MSKU4821930</Mono> · B/L <Mono>MEDU7724519</Mono>
            </span>
            <p className="m-desc">
              Hi, pls quote air freight <Evidence>DXB to Frankfurt</Evidence>, <Evidence>3 pallets</Evidence>{' '}
              <Evidence>120x80x100 cm</Evidence>, total <Evidence>420 kg</Evidence>.
            </p>
            <span>
              Visually hidden text follows:<VisuallyHidden> screen-reader only</VisuallyHidden>
            </span>
            <span>
              <span className="m-kbd">Ctrl K</span>
            </span>
          </Stack>
        </Section>

        <Section id="buttons" title="Buttons">
          <Stack gap={18}>
            {(['primary', 'secondary', 'ghost'] as const).map((variant) => (
              <Variant key={variant} label={variant}>
                <Cluster gap={10}>
                  <Button variant={variant} size="sm">
                    Small
                  </Button>
                  <Button variant={variant}>Approve &amp; send</Button>
                  <Button variant={variant} size="lg">
                    Review 7 approvals
                  </Button>
                  <Button variant={variant} loading>
                    Sending
                  </Button>
                  <Button variant={variant} disabled disabledReason="Needs a manager">
                    Disabled
                  </Button>
                  <Button variant={variant} href="#buttons">
                    Link button
                  </Button>
                </Cluster>
              </Variant>
            ))}
          </Stack>
        </Section>

        <Section id="status" title="Chips, dots and checks">
          <Variant label="Chips">
            <Cluster gap={8}>
              {TONES.map((tone) => (
                <Chip key={tone} tone={tone}>
                  {tone}
                </Chip>
              ))}
            </Cluster>
            <Cluster gap={8}>
              {TONES.map((tone) => (
                <Chip key={tone} tone={tone} dot>
                  {tone} with dot
                </Chip>
              ))}
            </Cluster>
          </Variant>
          <Variant label="Dots">
            <Cluster gap={14}>
              {TONES.map((tone) => (
                <Cluster key={tone} gap={6}>
                  <Dot tone={tone} />
                  <span className="m-desc">{tone}</span>
                </Cluster>
              ))}
            </Cluster>
          </Variant>
          <Variant label="Check lines">
            <Stack gap={10}>
              <CheckLine status="pass">Rates still valid on the ready date</CheckLine>
              <CheckLine status="warn">Couldn&apos;t read the gross weight clearly, please verify</CheckLine>
              <CheckLine status="fail">Supplier tax number missing</CheckLine>
            </Stack>
          </Variant>
        </Section>

        <Section id="tiles" title="Icon tiles and crew icons">
          <Variant label="Tones">
            <Cluster gap={10}>
              {TONES.map((tone) => (
                <IconTile key={tone} tone={tone}>
                  <Icon icon={Inbox} />
                </IconTile>
              ))}
              <IconTile tone="accent" size="lg" label="Pricing Officer">
                <CrewIcon role="pricing_officer" size={22} />
              </IconTile>
            </Cluster>
          </Variant>
          <Variant label="Crew roles">
            <Cluster gap={10}>
              {(
                [
                  'operations_coordinator',
                  'documentation_officer',
                  'shipment_controller',
                  'accounts_payable_officer',
                  'chief_of_staff',
                  'pricing_officer',
                  'procurement_officer',
                  'sales_coordinator',
                  'customer_service_officer',
                  'cost_controller',
                  'credit_controller',
                  'tender_analyst',
                  'knowledge_officer',
                ] as const
              ).map((role) => (
                <IconTile key={role} tone="accent" label={role.replace(/_/g, ' ')}>
                  <CrewIcon role={role} />
                </IconTile>
              ))}
            </Cluster>
          </Variant>
        </Section>

        <section aria-label="Stats" id="data">
          <Grid min={250} gap={16}>
            <Card glow className="m-span-2">
              <Stack gap={20}>
                <CardHeader
                  titleAs="h3"
                  title="Crew output today"
                  subtitle="since 07:00, all departments"
                  action={<SegmentedDemo />}
                />
                <Cluster gap={12} align="baseline">
                  <Num style={{ fontSize: 60, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1 }}>
                    {formatNumber(571)}
                  </Num>
                  <span style={{ fontSize: 15, color: 'var(--text-2)' }}>tasks handled</span>
                  <span className="m-delta-up">+12% vs last Tuesday</span>
                </Cluster>
                <Stack gap={8}>
                  <Cluster justify="space-between" style={{ fontSize: 13, color: 'var(--muted)' }}>
                    <span>Drafts approved without edits</span>
                    <Num style={{ color: 'var(--text)', fontWeight: 800 }}>{formatPercent(0.86)}</Num>
                  </Cluster>
                  <Progress value={86} label="Drafts approved without edits" />
                </Stack>
              </Stack>
            </Card>
            <Card>
              <Stat label="Quote requests" value={formatNumber(23)} note="17 of 23 answered within 30 min">
                <Progress value={74} thin label="Answered within 30 minutes" />
              </Stat>
            </Card>
            <Card>
              <Stat label="Checked today" value={formatNumber(227)} note="186 documents · 41 invoices">
                <Cluster gap={6}>
                  <Chip tone="warn">4 mismatches</Chip>
                  <Chip tone="warn">{formatMoney(312000, 'AED')} flagged</Chip>
                </Cluster>
              </Stat>
            </Card>
            <Card>
              <Stat
                label="Requests received"
                value={formatNumber(386)}
                delta={{ text: '+9% vs September', direction: 'up' }}
              />
            </Card>
            <Card>
              <Stat
                label="Win rate"
                value={formatPercent(0.27)}
                delta={{ text: '-3 points vs September', direction: 'down' }}
              />
            </Card>
            <Card>
              <Stat
                label="Money flagged"
                value={formatMoney(1864000, 'AED')}
                valueTone="accent"
                note="before it was paid"
              />
            </Card>
          </Grid>
        </section>

        <Section id="rows" title="List rows">
          <Stack gap={10}>
            <ListRow
              tile={
                <IconTile tone="accent">
                  <CrewIcon role="pricing_officer" />
                </IconTile>
              }
              meta="Pricing Officer · 4 min ago"
              title="Quote ready: Air, Dubai → Frankfurt, 480 kg chargeable"
              desc={`Al Majid Trading · 2 options · best ${formatMoney(581600, 'AED')}`}
              actions={
                <>
                  <Button href="#rows">Review</Button>
                  <Button variant="primary">Approve &amp; send</Button>
                </>
              }
            />
            <ListRow
              tile={
                <IconTile tone="warn">
                  <CrewIcon role="documentation_officer" />
                </IconTile>
              }
              meta="Documentation Officer · 12 min ago"
              title="Weight mismatch before the B/L is final"
              desc="Draft B/L 18,400 kg vs packing list 18,040 kg · MSKU 4821930"
              actions={<Button href="#rows">Compare documents</Button>}
            />
            <ListRow
              selected
              tile={
                <IconTile tone="crit">
                  <Icon icon={TriangleAlert} />
                </IconTile>
              }
              meta="Accounts Payable Officer · 1 h ago"
              title="VAT check failed: supplier tax number missing (selected)"
              desc={`Desert Logistics · INV-5521 · ${formatMoney(483000, 'AED')} incl. VAT`}
              href="#rows"
            />
          </Stack>
        </Section>

        <Section id="table" title="Data table">
          <DataTable
            caption="Sample shipments"
            rows={SHIPMENTS}
            rowKey={(row) => row.ref}
            columns={[
              { key: 'ref', header: 'Shipment', render: (row) => <a href="#table">{row.ref}</a> },
              { key: 'customer', header: 'Customer', render: (row) => row.customer },
              { key: 'mode', header: 'Mode', render: (row) => row.mode },
              { key: 'route', header: 'Route', render: (row) => row.route },
              { key: 'key', header: 'Key date', render: (row) => row.keyDate },
              { key: 'docs', header: 'Documents', render: (row) => row.docs },
              { key: 'status', header: 'Status', render: (row) => row.status },
              { key: 'handled', header: 'Handled by', render: (row) => row.handledBy },
            ]}
          />
          <DataTable
            caption="Empty table"
            rows={[] as SampleShipment[]}
            rowKey={(row) => row.ref}
            empty={<EmptyState>No shipments match these filters.</EmptyState>}
            columns={[
              { key: 'ref', header: 'Shipment', render: (row) => row.ref },
              { key: 'amount', header: 'Amount (AED)', align: 'right', render: (row) => row.docs },
            ]}
          />
        </Section>

        <Section id="fields" title="Fields and insets">
          <FieldGrid>
            <Field label="Route" value="DXB → FRA" />
            <Field label="Pieces" value="3 pallets" />
            <Field label="Gross weight" value="420 kg" />
            <Field label="Chargeable" value="480 kg" tone="accent" />
            <Field label="Container" value="MSKU4821930" mono />
            <Field label="Ready" value="Thu 29 Oct" tone="warn" hint="Check this value" />
          </FieldGrid>
          <Inset>
            <p className="m-desc" style={{ margin: 0 }}>
              Dear Mr. Hassan, thank you for your enquiry. This is an inset block, used for draft replies.
            </p>
          </Inset>
          <Divider />
        </Section>

        <Section id="timeline" title="Timeline">
          <Timeline
            label="Crew activity"
            items={[
              { id: 1, title: 'Pricing Officer drafted Q-1194', meta: '09:42 · Air DXB → FRA', state: 'now' },
              {
                id: 2,
                title: 'Operations Coordinator linked 14 emails',
                meta: '09:40 · 6 shipments updated',
                state: 'done',
              },
              { id: 3, title: 'Customs cleared', meta: 'needs invoice', state: 'todo' },
            ]}
          />
        </Section>

        <Section id="forms" title="Forms">
          <Grid min={220} gap={16}>
            <Label label="Customer name">
              <Input placeholder="Al Majid Trading" />
            </Label>
            <Label label="Default margin" help="Markup on cost">
              <InputWithSuffix suffix="%" defaultValue="14" inputMode="decimal" />
            </Label>
            <Label label="Minimum margin" error="Must be between 0 and 100">
              <InputWithSuffix suffix="%" defaultValue="-2" aria-invalid="true" />
            </Label>
            <Label label="Mode">
              <Select
                placeholder="Any mode"
                options={[
                  { value: 'sea', label: 'Sea' },
                  { value: 'air', label: 'Air' },
                  { value: 'road', label: 'Road' },
                ]}
              />
            </Label>
            <Label label="Disabled field">
              <Input disabled defaultValue="Read only for clients" />
            </Label>
            <SearchInput label="Filter shipments" placeholder="Shipment, B/L, container, customer" />
          </Grid>
          <Label label="Draft reply">
            <Textarea defaultValue={'Dear Mr. Hassan,\n\nThank you for your enquiry.'} rows={4} />
          </Label>
          <Label label="Arabic draft (right to left)">
            <Textarea defaultValue="عزيزي السيد حسن، شكراً لاستفساركم." rows={2} />
          </Label>
          <FileDropDemo />
        </Section>

        <Section id="controls" title="Segmented controls, tabs and switches">
          <Variant label="Segmented (buttons)">
            <div>
              <SegmentedDemo />
            </div>
          </Variant>
          <Variant label="Segmented (links)">
            <div>
              <Segmented
                label="Invoices period"
                value="month"
                options={[
                  { value: 'today', label: 'Today', href: '?period=today' },
                  { value: 'month', label: 'October', href: '?period=month' },
                  { value: 'quarter', label: 'Quarter', href: '?period=quarter' },
                ]}
              />
            </div>
          </Variant>
          <Variant label="Tabs (buttons, tablist pattern)">
            <TabsDemo />
          </Variant>
          <Variant label="Tabs (links)">
            <Tabs
              label="Settings sections"
              value="pricing"
              items={[
                { id: 'pricing', label: 'Pricing and margins', href: '#controls' },
                { id: 'approvals', label: 'Approvals', href: '#controls' },
                { id: 'invoices', label: 'Invoices and VAT', href: '#controls' },
              ]}
            />
          </Variant>
          <Variant label="Switches">
            <SwitchDemo />
          </Variant>
        </Section>

        <Section id="frame" title="App frame pieces">
          <Breadcrumbs items={[{ label: 'Shipments', href: '#frame' }, { label: 'KCS-10318' }]} />
          <Cluster gap={10}>
            <IconButton label="Notifications" icon={<Icon icon={Bell} />} badge />
            <IconButton label="Search" icon={<Icon icon={Search} />} />
            <Avatar initials="NB" name="Nawfel Bacha" />
          </Cluster>
        </Section>

        <Section id="overlays" title="Dialog and toasts">
          <Cluster gap={10}>
            <DialogDemo />
            <ToastDemo />
          </Cluster>
        </Section>

        <Section id="states" title="Empty, error and loading states">
          <Grid min={280} gap={16}>
            <Card>
              <EmptyState
                icon={<CircleCheck size={18} strokeWidth={1.8} aria-hidden="true" />}
                action={<Button href="#states">Open connections</Button>}
              >
                No approvals waiting. Your crew will post new drafts here.
              </EmptyState>
            </Card>
            <Card>
              <ErrorState traceCode={traceCode} action={<Button>Try again</Button>}>
                The shipments list didn&apos;t load.
              </ErrorState>
            </Card>
            <Card>
              <LoadingRows rows={3} height={52} />
            </Card>
            <Card>
              <Stack gap={10}>
                <Skeleton width="40%" height={14} />
                <Skeleton width="70%" height={34} />
                <Skeleton height={12} radius={999} />
              </Stack>
            </Card>
          </Grid>
        </Section>

        <Section id="phone" title="Phone shell">
          <p className="m-desc">
            Top-level screen with the tab bar (left) and a detail screen with the sticky action bar (right).
            Below 768 px the app renders these instead of the desktop layout.
          </p>
          <Cluster gap={24} align="flex-start">
            <PhoneFrame label="Top-level phone screen">
              <MobileShell>
                <MobileTopBar
                  title="Mission Control"
                  subtitle="Kanzara Cargo Services"
                  actions={
                    <>
                      <MobileIconButton label="Search" icon={<Icon icon={Search} />} />
                      <MobileIconButton label="Notifications" icon={<Icon icon={Bell} />} pip />
                    </>
                  }
                />
                <MobileBody as="div">
                  <MobileHello
                    eyebrow="Tuesday, 27 October"
                    title="Good morning, Faisal"
                    sub="Your crew handled 571 tasks since 07:00. Seven need your decision."
                  />
                  <Button variant="primary" size="lg" block href="#phone">
                    Review 7 approvals
                  </Button>
                  <MobileCard glow>
                    <Stack gap={14}>
                      <Cluster justify="space-between">
                        <span className="m-h3">Crew output today</span>
                        <Chip tone="ok" dot>
                          8 working
                        </Chip>
                      </Cluster>
                      <Progress value={86} label="Drafts approved without edits" height={10} />
                    </Stack>
                  </MobileCard>
                  <StatGrid>
                    <MobileStat label="Quote requests" value="23" note="median reply 12 min" />
                    <MobileStat
                      label="Checked today"
                      value="227"
                      note={`${formatMoney(312000, 'AED')} flagged`}
                      noteTone="warn"
                    />
                  </StatGrid>
                  <FilterChips
                    label="Shipment filters"
                    items={[
                      { label: 'Needs attention', count: 4, href: '#phone', active: true },
                      { label: 'All', href: '#phone-all' },
                      { label: 'Sea', href: '#phone-sea' },
                      { label: 'Air', href: '#phone-air' },
                      { label: 'Road', href: '#phone-road' },
                    ]}
                  />
                  <Segmented
                    label="Phone period"
                    fullWidth
                    value="weekly"
                    options={[
                      { value: 'weekly', label: 'Weekly', href: '#phone' },
                      { value: 'monthly', label: 'Monthly', href: '#phone-monthly' },
                    ]}
                  />
                  <MobileSection title="Waiting for you" link={{ href: '#phone', label: 'See all 7' }}>
                    <MobileList>
                      <MobileListItem
                        selected
                        metaAccent
                        tile={
                          <IconTile tone="accent">
                            <CrewIcon role="pricing_officer" size={17} />
                          </IconTile>
                        }
                        meta="Pricing Officer · 4 min ago"
                        title="Quote: Air, Dubai → Frankfurt"
                        desc={`Al Majid Trading · best option ${formatMoney(581600, 'AED')}`}
                        actions={
                          <>
                            <Button href="#phone">Review</Button>
                            <Button variant="primary">Approve &amp; send</Button>
                          </>
                        }
                      />
                      <MobileListItem
                        tile={
                          <IconTile tone="warn">
                            <CrewIcon role="documentation_officer" size={17} />
                          </IconTile>
                        }
                        meta="Documentation Officer · 12 min"
                        title="Weight mismatch on draft B/L"
                        desc="18,400 kg vs 18,040 kg · KCS-10342"
                        href="#phone"
                      />
                      <MobileListItem
                        tile={
                          <IconTile tone="crit">
                            <Icon icon={TriangleAlert} size={17} />
                          </IconTile>
                        }
                        meta="Tax number missing"
                        title="Desert Logistics"
                        desc="INV-5521"
                        amount={formatMoney(483000, 'AED', { decimals: 'always' })}
                        href="#phone"
                      />
                    </MobileList>
                  </MobileSection>
                  <MobileSection title="Workspace">
                    <GroupedList>
                      <Cell title="Quotes" desc="Drafts, sent and won" href="#phone" />
                      <Cell
                        title="Your crew"
                        desc="What each crew member is doing"
                        value={
                          <Chip tone="ok" dot>
                            8 working
                          </Chip>
                        }
                        href="#phone"
                      />
                      <Cell
                        title="Require supplier TRN"
                        value={<Switch label="Require supplier TRN" defaultChecked />}
                      />
                    </GroupedList>
                  </MobileSection>
                </MobileBody>
                <TabBar
                  items={[
                    { label: 'Home', href: '#phone', icon: <House {...TAB_ICON_PROPS} />, active: true },
                    {
                      label: 'Approvals',
                      href: '#phone-approvals',
                      icon: <CircleCheck {...TAB_ICON_PROPS} />,
                      badge: 7,
                    },
                    { label: 'Shipments', href: '#phone-shipments', icon: <Package {...TAB_ICON_PROPS} /> },
                    { label: 'Invoices', href: '#phone-invoices', icon: <Receipt {...TAB_ICON_PROPS} /> },
                    { label: 'More', href: '#phone-more', icon: <Ellipsis {...TAB_ICON_PROPS} /> },
                  ]}
                />
              </MobileShell>
            </PhoneFrame>

            <PhoneFrame label="Detail phone screen">
              <MobileShell>
                <MobileTopBar
                  title="KCS-10318"
                  subtitle="Al Noor Trading · Sea FCL"
                  back={{ href: '#phone', label: 'Back to shipments' }}
                  actions={<MobileIconButton label="New quote" icon={<Icon icon={Plus} />} />}
                />
                <MobileBody as="div">
                  <MobileCard glow>
                    <Stack gap={8}>
                      <div>
                        <Chip tone="crit" dot>
                          Commercial invoice missing
                        </Chip>
                      </div>
                      <span className="mm-h1">Ningbo → Jebel Ali</span>
                    </Stack>
                  </MobileCard>
                  <MobileSection title="Details">
                    <MobileCard>
                      <KeyValue label="B/L" value={<Mono>MEDU7724519</Mono>} />
                      <KeyValue label="Container" value={<Mono>MSCU6612083</Mono>} />
                      <KeyValue label="Billed to customer" value={formatMoney(1425000, 'AED')} />
                    </MobileCard>
                  </MobileSection>
                  <MobileSection title="Documents" aside={<span className="mm-meta">5 of 7 received</span>}>
                    <EmptyState icon={<Inbox size={18} strokeWidth={1.8} aria-hidden="true" />}>
                      Documents appear here as the crew receives them.
                    </EmptyState>
                  </MobileSection>
                </MobileBody>
                <StickyActionBar>
                  <Button>Edit chase</Button>
                  <Button variant="primary">Send chase</Button>
                </StickyActionBar>
              </MobileShell>
            </PhoneFrame>
          </Cluster>
        </Section>
      </main>
    </AppPage>
  );
}
