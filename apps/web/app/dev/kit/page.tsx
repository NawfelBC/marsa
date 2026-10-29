import { formatMoney, formatNumber } from '@marsa/core/format';
import { newTraceId, traceShortCode } from '@marsa/core/trace';
import {
  Badge,
  Breadcrumbs,
  Button,
  CheckLine,
  CheckList,
  DataTable,
  EmptyState,
  ErrorState,
  Fact,
  FactsStrip,
  IconButton,
  IconTile,
  InputWithSuffix,
  KeyValue,
  Kbd,
  Label,
  ListRow,
  LoadingRows,
  Logo,
  LogoAvatar,
  LogoMark,
  LogoTile,
  MobileTopBar,
  Notice,
  PageHeader,
  Panel,
  Progress,
  ProgressSteps,
  SearchField,
  Section,
  Select,
  SideNav,
  Skeleton,
  Stat,
  StatusDot,
  StickyActionBar,
  TAB_ICON_PROPS,
  TabBar,
  Textarea,
  ThemeToggle,
  Timeline,
} from '@marsa/ui';
import {
  Bell,
  CircleCheck,
  CircleX,
  Ellipsis,
  FileText,
  House,
  Inbox,
  Package,
  ReceiptText,
  Tag,
  TriangleAlert,
} from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { devToolsEnabled } from '@/lib/dev-tools';
import { env } from '@/lib/env';
import { requestTheme } from '@/lib/theme';
import { plexArabic } from '../../fonts-arabic';
import {
  DialogDemo,
  FileDropDemo,
  SegmentedDemo,
  SwitchDemo,
  TabsDemo,
  ToastDemo,
  TokenHex,
} from './interactive';

// The kit page (design/screens/Foundations, /dev/kit): the foundations sheet, then every packages/ui
// component in its variants. Never available in demo or production. Sample values are illustrative and go
// through the same formatting helpers as the app.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'UI foundations', robots: { index: false } };

const SWATCHES: Array<{ token: string; label: string }> = [
  { token: '--bg', label: 'bg' },
  { token: '--surface', label: 'surface' },
  { token: '--hover', label: 'hover' },
  { token: '--line', label: 'line' },
  { token: '--text', label: 'text / ink' },
  { token: '--muted', label: 'muted' },
  { token: '--accent', label: 'accent' },
  { token: '--accent-text', label: 'accent text' },
];

const RULES: Array<[string, string]> = [
  [
    'The next action is always obvious.',
    'Every screen opens with what needs a person, and one dark button to do it.',
  ],
  ['Lines, not boxes.', 'Rows are divided by 1 px lines. A panel border only when content needs grouping.'],
  ['Say it once.', 'No duplicated titles, no KPI cards repeating what a tab count already says.'],
  ['Numbers line up.', 'Tabular figures, right-aligned money, units always shown.'],
  [
    'Evidence beside the decision.',
    'The source text and the checks sit next to the draft, never on another page.',
  ],
];

/** The logo family (docs/08-design-system.md §12) on one theme: lockups, mark, tile and avatar. */
function LogoCard({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <section className={`panel kit-card theme-${theme}`} aria-labelledby={`kit-logo-${theme}`}>
      <h2 className="h2" id={`kit-logo-${theme}`}>
        Logo · {theme}
      </h2>
      <div className="stack" style={{ gap: 18 }}>
        <Logo size={32} bilingual />
        <div className="cluster" style={{ gap: 24, alignItems: 'center' }}>
          <Logo size={20} />
          <Logo size={17} />
          <Logo size={14} />
        </div>
        <div className="cluster" style={{ gap: 16, alignItems: 'center' }}>
          <LogoMark size={48} title="Marsa" />
          <LogoMark size={24} />
          <LogoMark size={16} />
          <span className="c-muted">
            <LogoMark size={24} />
          </span>
          <LogoTile size={48} />
          <LogoTile size={24} />
          <LogoAvatar size={36} />
        </div>
        <span className="lbl">
          Logo 32 bilingual · 20 · 17 · 14 · mark 48 · 24 · 16 · muted · tile 48 · 24 · avatar 36
        </span>
      </div>
    </section>
  );
}

function ColourCard({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <section className={`panel kit-card theme-${theme}`} aria-labelledby={`kit-colour-${theme}`}>
      <h2 className="h2" id={`kit-colour-${theme}`}>
        Colour · {theme}
      </h2>
      <div className="kit-swatches">
        {SWATCHES.map((s) => (
          <div key={s.token} className="kit-sw">
            <i style={{ background: `var(${s.token})` }} />
            <div>
              <div>{s.label}</div>
              <TokenHex name={s.token} />
            </div>
          </div>
        ))}
      </div>
      <div className="kit-badges">
        <Badge tone="crit">Blocking</Badge>
        <Badge tone="warn">Check</Badge>
        <Badge tone="ok">Done</Badge>
        <Badge tone="info">Waiting</Badge>
      </div>
    </section>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Section title={title} className="kit-block">
      <div className="kit-block-body">{children}</div>
    </Section>
  );
}

const ICON = { size: 15, strokeWidth: 1.8, 'aria-hidden': true } as const;

export default async function KitPage() {
  if (!devToolsEnabled(env().APP_ENV)) notFound();
  const theme = await requestTheme();
  const trace = traceShortCode(newTraceId());
  const shipments = [
    {
      ref: 'KCS-10318',
      route: 'Ningbo → Jebel Ali',
      status: 'crit' as const,
      needs: 'Commercial invoice missing',
      total: 581_600,
    },
    {
      ref: 'KCS-10342',
      route: 'Jebel Ali → Mundra',
      status: 'warn' as const,
      needs: 'Weight mismatch on B/L',
      total: 1_240_050,
    },
    {
      ref: 'KCS-10377',
      route: 'Dubai → Frankfurt',
      status: 'info' as const,
      needs: 'Quote awaiting approval',
      total: 215_000,
    },
  ];

  return (
    <div className={`app kit ${plexArabic.variable}`}>
      <header className="kit-head">
        <div className="stack" style={{ gap: 6 }}>
          <div className="cluster" style={{ gap: 10, alignItems: 'center' }}>
            <LogoTile size={28} />
            <h1 className="h1">Marsa UI foundations</h1>
          </div>
          <p className="page-sub" style={{ maxWidth: '70ch' }}>
            Calm, light and precise. Structure comes from spacing and thin dividers, not boxes. Orange is the
            brand mark and the signal for &ldquo;needs you&rdquo;, never decoration.
          </p>
        </div>
        <div className="cluster" style={{ gap: 12, alignItems: 'center' }}>
          <span className="lbl">Geist · Geist Mono · 6 px controls · 8 px panels</span>
          <ThemeToggle initial={theme} />
        </div>
      </header>

      <div className="kit-grid kit-grid-3">
        <ColourCard theme="light" />
        <ColourCard theme="dark" />
        <section className="panel kit-card" aria-labelledby="kit-type">
          <h2 className="h2" id="kit-type">
            Type
          </h2>
          <div className="kit-type">
            <div>
              <span style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em' }}>Page title</span>
              <span className="lbl">22 / 600</span>
            </div>
            <div>
              <span style={{ fontSize: 14.5, fontWeight: 600 }}>Section title</span>
              <span className="lbl">14.5 / 600</span>
            </div>
            <div>
              <span style={{ fontSize: 14 }}>Body and table text</span>
              <span className="lbl">14 / 400</span>
            </div>
            <div>
              <span className="meta">Meta line, labels</span>
              <span className="lbl">12.5 / 400</span>
            </div>
            <div>
              <span className="num" style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.03em' }}>
                {formatNumber(571)}
              </span>
              <span className="lbl">30 / 600 · tabular</span>
            </div>
            <div>
              <span className="mono">MSKU 4821930</span>
              <span className="lbl">Mono · IDs only</span>
            </div>
          </div>
        </section>
      </div>

      <div className="kit-grid kit-grid-2">
        <LogoCard theme="light" />
        <LogoCard theme="dark" />
      </div>

      <div className="kit-grid kit-grid-2">
        <section className="panel kit-card" aria-labelledby="kit-actions">
          <h2 className="h2" id="kit-actions">
            Actions
          </h2>
          <div className="cluster" style={{ gap: 10 }}>
            <Button variant="primary">Approve and send</Button>
            <Button>Edit draft</Button>
            <Button variant="ghost">Reject</Button>
            <Button size="sm">Review quote</Button>
          </div>
          <p className="meta" style={{ margin: 0, fontSize: 13 }}>
            One dark primary per area. Secondary for the next most likely step, ghost for the rest. 32 px on
            desktop, 48 px on phones.
          </p>
          <div className="cluster" style={{ gap: 18, paddingTop: 4 }}>
            <StatusDot tone="crit">Invoice missing</StatusDot>
            <StatusDot tone="warn">Mismatch</StatusDot>
            <StatusDot tone="info">Awaiting approval</StatusDot>
            <StatusDot tone="ok">On track</StatusDot>
            <StatusDot tone="muted">Waiting for shipper</StatusDot>
          </div>
          <p className="meta" style={{ margin: 0, fontSize: 13 }}>
            In tables, status is a dot and a word. Filled badges are kept for the one status that matters on a
            page header.
          </p>
        </section>
        <section className="panel kit-card" aria-labelledby="kit-rules">
          <h2 className="h2" id="kit-rules">
            Rules
          </h2>
          <ol className="kit-rules">
            {RULES.map(([title, text], i) => (
              <li key={title}>
                <span className="num">{String(i + 1).padStart(2, '0')}</span>
                <span>
                  <b>{title}</b> {text}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <h2 className="h1 kit-part">Components</h2>

      <Block title="Buttons and status">
        <div className="cluster" style={{ gap: 10 }}>
          <Button variant="primary" size="lg">
            Start reviewing <Kbd>R</Kbd>
          </Button>
          <Button variant="danger">Reject</Button>
          <Button loading>Saving</Button>
          <Button disabled disabledReason="Needs a manager">
            Disabled
          </Button>
          <IconButton label="Notifications, 3 unread" icon={<Bell {...ICON} />} dot />
        </div>
        <div className="cluster" style={{ gap: 8 }}>
          <Badge tone="accent">Needs you</Badge>
          <Badge>Draft</Badge>
          <Badge tone="info">Sent</Badge>
        </div>
      </Block>

      <Block title="Lists and tables">
        <Panel>
          <ListRow
            tile={
              <IconTile>
                <Tag {...ICON} />
              </IconTile>
            }
            title="Quote ready: Air DXB → FRA"
            meta={`Al Majid Trading · best ${formatMoney(581_600, 'AED')} · Pricing Officer`}
            age="4 min"
            actions={
              <Button size="sm" href="#">
                Review quote
              </Button>
            }
          />
          <ListRow
            tile={
              <IconTile tone="warn">
                <FileText {...ICON} />
              </IconTile>
            }
            title="Weight mismatch on draft B/L"
            meta={
              <>
                <span className="mono">MSKU 4821930</span> · 18,400 vs 18,040 kg
              </>
            }
            age="12 min"
          />
        </Panel>
        <Panel>
          <DataTable
            caption="Sample shipments"
            rows={shipments}
            rowKey={(r) => r.ref}
            columns={[
              { key: 'ref', header: 'Shipment', strong: true, render: (r) => r.ref },
              { key: 'route', header: 'Route', render: (r) => r.route },
              {
                key: 'needs',
                header: 'Needs',
                render: (r) => <StatusDot tone={r.status}>{r.needs}</StatusDot>,
              },
              { key: 'total', header: 'Value', align: 'right', render: (r) => formatMoney(r.total, 'AED') },
            ]}
          />
        </Panel>
      </Block>

      <Block title="Facts, steps and timeline">
        <FactsStrip variant="text">
          <Fact label="Pieces" value="3 pallets" />
          <Fact label="Chargeable" value="480 kg" />
          <Fact label="Commodity" value="Spare parts" />
          <Fact label="Ready" value="Thu 29 Oct" />
        </FactsStrip>
        <FactsStrip>
          <Fact label="Quotes" value="23" note="17 within 30 min" />
          <Fact label="Win rate" value="38%" />
          <Fact label="Flagged" value={formatMoney(312_000, 'AED')} tone="warn" />
        </FactsStrip>
        <div className="kit-grid kit-grid-2">
          <KeyValue
            items={[
              { label: 'Customer', value: 'Al Noor Trading' },
              { label: 'Terms', value: '30 days' },
              { label: 'Carrier', value: 'Maersk' },
            ]}
          />
          <Stat
            label="Tasks handled since 07:00"
            value="571"
            delta={{ text: '+12% vs last Tuesday', tone: 'good' }}
          />
        </div>
        <Progress value={86} label="Drafts approved without edits" />
        <ProgressSteps
          label="Shipment progress"
          steps={[
            { key: 'booked', label: 'Booked', meta: '12 Oct', state: 'done' },
            { key: 'sailed', label: 'Sailed', meta: '15 Oct', state: 'done' },
            { key: 'arriving', label: 'Arriving', meta: '29 Oct', state: 'now' },
            { key: 'cleared', label: 'Cleared', state: 'todo' },
          ]}
        />
        <div className="kit-grid kit-grid-2">
          <Timeline
            label="History"
            items={[
              {
                id: 1,
                title: 'Pricing Officer drafted Q-1194',
                meta: 'Air DXB → FRA',
                aside: '09:42',
                state: 'now',
              },
              { id: 2, title: 'Request received', meta: 'Al Majid Trading', aside: '09:41', state: 'done' },
            ]}
          />
          <CheckList label="Checked">
            <CheckLine>Rate sheet current (Emirates SkyCargo, October)</CheckLine>
            <CheckLine>Margin 14%, above your 10% minimum</CheckLine>
            <CheckLine status="warn" icon={<TriangleAlert size={15} strokeWidth={2} aria-hidden />}>
              Volumetric weight above actual
            </CheckLine>
          </CheckList>
        </div>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--text-2)' }}>
          Hi, pls quote air freight <mark>DXB to Frankfurt</mark>, <mark>3 pallets</mark>{' '}
          <mark>120×80×100 cm</mark>, total <mark>420 kg</mark>.
        </p>
      </Block>

      <Block title="Forms">
        <div className="kit-grid kit-grid-3">
          <Label label="Customer reference">
            <input className="inp" placeholder="PO-4471" />
          </Label>
          <Label label="Minimum margin" help="Applied to every quote">
            <InputWithSuffix suffix="%" defaultValue="10" inputMode="decimal" />
          </Label>
          <Label label="Mode">
            <Select
              name="mode"
              defaultValue="air"
              options={[
                { value: 'sea_fcl', label: 'Sea · FCL' },
                { value: 'air', label: 'Air' },
                { value: 'road', label: 'Road' },
              ]}
            />
          </Label>
        </div>
        <Label label="Draft reply" error="Say what changed before sending">
          <Textarea rows={3} defaultValue="Dear Hassan, please find our offer below." />
        </Label>
        <SearchField label="Search shipments" placeholder="Shipment, B/L, container, customer" />
        <FileDropDemo />
      </Block>

      <Block title="Tabs, segments and switches">
        <TabsDemo />
        <SegmentedDemo />
        <SwitchDemo />
      </Block>

      <Block title="Shell pieces">
        <Breadcrumbs items={[{ label: 'Shipments', href: '#' }, { label: 'KCS-10318' }]} />
        <PageHeader
          eyebrow="Tuesday, 27 October"
          title="Good morning, Faisal"
          sub="7 need your decision."
          actions={<Button variant="primary">Start reviewing</Button>}
        />
        <div className="kit-side">
          <SideNav
            label="Main"
            items={[
              {
                key: 'home',
                label: 'Home',
                href: '#',
                icon: <House size={16} strokeWidth={1.7} aria-hidden />,
                active: true,
              },
              {
                key: 'approvals',
                label: 'Approvals',
                href: '#',
                icon: <CircleCheck size={16} strokeWidth={1.7} aria-hidden />,
                count: 7,
                countLabel: '7 waiting for you',
              },
              {
                key: 'inbox',
                label: 'Inbox',
                href: '#',
                icon: <Inbox size={16} strokeWidth={1.7} aria-hidden />,
              },
              {
                key: 'shipments',
                label: 'Shipments',
                href: '#',
                icon: <Package size={16} strokeWidth={1.7} aria-hidden />,
                note: '142',
              },
            ]}
          />
        </div>
      </Block>

      <Block title="Dialog and toasts">
        <div className="cluster" style={{ gap: 10 }}>
          <DialogDemo />
          <ToastDemo />
        </div>
      </Block>

      <Block title="Empty, error and loading states">
        <div className="kit-grid kit-grid-3">
          <Panel>
            <EmptyState
              icon={<Package size={18} strokeWidth={1.8} aria-hidden />}
              title="No shipments yet"
              action={
                <Button variant="primary" size="sm">
                  Connect inbox
                </Button>
              }
            >
              They appear here as soon as your inbox is connected and the first booking email arrives.
            </EmptyState>
          </Panel>
          <Panel>
            <ErrorState
              icon={<CircleX size={18} strokeWidth={1.8} aria-hidden />}
              title="This shipment didn't load"
              traceCode={trace}
              action={
                <Button variant="primary" size="sm">
                  Retry
                </Button>
              }
            />
          </Panel>
          <Panel>
            <LoadingRows rows={4} label="Loading approvals" />
          </Panel>
        </div>
        <Notice
          icon={<TriangleAlert size={15} strokeWidth={1.8} aria-hidden />}
          tone="warn"
          title="Outlook connection expired"
          actions={
            <Button variant="primary" size="sm">
              Reconnect
            </Button>
          }
        >
          New emails aren&rsquo;t being read. Reconnect to catch up; nothing is lost.
        </Notice>
        <div className="stack" style={{ gap: 8 }} aria-hidden="true">
          <Skeleton width="30%" />
          <Skeleton width="60%" height={18} />
        </div>
      </Block>

      <Block title="Phone shell">
        <figure className="kit-phone" aria-label="Top-level phone screen">
          <div className="app mob kit-phone-frame">
            <MobileTopBar
              brand
              title="Kanzara Cargo"
              actions={
                <IconButton
                  touch
                  label="Notifications"
                  icon={<Bell size={19} strokeWidth={1.7} aria-hidden />}
                  dot
                />
              }
            />
            <div className="mob-body" style={{ paddingBottom: 16 }}>
              <span className="meta">Waiting for you</span>
            </div>
            <StickyActionBar>
              <Button style={{ flex: '0 0 96px' }}>Edit</Button>
              <Button variant="primary" style={{ flex: 1 }}>
                Approve and send
              </Button>
            </StickyActionBar>
            <TabBar
              label="Phone tabs"
              items={[
                { key: 'home', label: 'Home', href: '#', icon: <House {...TAB_ICON_PROPS} />, active: true },
                {
                  key: 'approvals',
                  label: 'Approvals',
                  href: '#',
                  icon: <CircleCheck {...TAB_ICON_PROPS} />,
                  badge: 7,
                },
                { key: 'shipments', label: 'Shipments', href: '#', icon: <Package {...TAB_ICON_PROPS} /> },
                { key: 'invoices', label: 'Invoices', href: '#', icon: <ReceiptText {...TAB_ICON_PROPS} /> },
                { key: 'more', label: 'More', href: '#', icon: <Ellipsis {...TAB_ICON_PROPS} /> },
              ]}
            />
          </div>
        </figure>
      </Block>
    </div>
  );
}
