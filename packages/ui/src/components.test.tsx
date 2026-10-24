import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AppPage,
  Avatar,
  Brand,
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  Cell,
  CheckLine,
  Chip,
  CountBadge,
  CrewIcon,
  DataTable,
  DesktopOnly,
  EmptyState,
  ErrorState,
  Field,
  FieldGrid,
  FilterChips,
  GroupedList,
  IconButton,
  IconTile,
  Input,
  InputWithSuffix,
  KeyValue,
  Label,
  ListRow,
  LoadingRows,
  MobileListItem,
  MobileOnly,
  MobileTopBar,
  PillNav,
  Progress,
  SearchInput,
  Segmented,
  Select,
  Stat,
  StickyActionBar,
  Switch,
  TabBar,
  Tabs,
  Textarea,
  Timeline,
  TopBar,
} from './index';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe('desktop frame', () => {
  it('renders the brand link and logo mark', () => {
    const out = html(<Brand href="/app" />);
    expect(out).toContain('class="m-brand"');
    expect(out).toContain('href="/app"');
    expect(out).toContain('class="m-logo"');
    expect(out).toContain('Marsa');
  });

  it('marks the active pill with aria-current and hides zero counts', () => {
    const out = html(
      <PillNav
        items={[
          { label: 'Mission Control', href: '/app', active: true },
          { label: 'Approvals', href: '/app/approvals', count: 7 },
          { label: 'Quotes', href: '/app/quotes', count: 0 },
        ]}
      />,
    );
    expect(out).toContain('class="m-pill is-on" href="/app" aria-current="page"');
    expect(out).toContain('<span class="m-count" aria-label="7 pending">7</span>');
    expect(out.match(/m-count/g)).toHaveLength(1);
  });

  it('CountBadge renders nothing for 0', () => {
    expect(html(<CountBadge n={0} />)).toBe('');
  });

  it('wraps pages in the 1320px column and the top bar in a header', () => {
    const out = html(
      <AppPage>
        <TopBar tools={<Avatar initials="FR" name="Faisal Rahman" />} />
      </AppPage>,
    );
    expect(out).toMatch(/^<div class="m-page"><div class="m-wrap"><header class="m-top">/);
    expect(out).toContain('role="img" aria-label="Faisal Rahman"');
  });

  it('requires an accessible name on icon buttons and shows the dot', () => {
    const out = html(<IconButton label="Notifications" icon={<span />} badge />);
    expect(out).toContain('aria-label="Notifications"');
    expect(out).toContain('m-iconbtn-dot');
  });

  it('breadcrumbs mark the current page and link the rest', () => {
    const out = html(
      <Breadcrumbs items={[{ label: 'Shipments', href: '/app/shipments' }, { label: 'KCS-10318' }]} />,
    );
    expect(out).toContain('aria-label="Breadcrumb"');
    expect(out).toContain('<a href="/app/shipments">Shipments</a>');
    expect(out).toContain('<span aria-current="page">KCS-10318</span>');
  });

  it('search shows the shortcut hint and a hidden label', () => {
    const out = html(<SearchInput label="Search" shortcut="Ctrl K" placeholder="Search anything" />);
    expect(out).toContain('class="m-search"');
    expect(out).toContain('<span class="m-sr">Search</span>');
    expect(out).toContain('Ctrl K');
  });
});

describe('buttons', () => {
  it.each([
    ['primary', 'm-btn m-btn--primary'],
    ['secondary', 'm-btn m-btn--secondary'],
    ['ghost', 'm-btn m-btn--ghost'],
  ] as const)('renders the %s variant', (variant, cls) => {
    expect(html(<Button variant={variant}>Go</Button>)).toContain(`class="${cls}"`);
  });

  it('defaults to type=button and supports sizes', () => {
    const out = html(
      <Button variant="primary" size="lg">
        Review 7 approvals
      </Button>,
    );
    expect(out).toContain('type="button"');
    expect(out).toContain('m-btn--lg');
  });

  it('loading keeps the label (for width), shows a spinner and disables', () => {
    const out = html(<Button loading>Approve &amp; send</Button>);
    expect(out).toContain('is-loading');
    expect(out).toContain('disabled=""');
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('m-spinner');
    expect(out).toContain('Approve &amp; send');
  });

  it('disabled buttons with a reason stay focusable and describe why', () => {
    const out = html(
      <Button disabled disabledReason="Needs a manager">
        Approve
      </Button>,
    );
    expect(out).toContain('title="Needs a manager"');
    expect(out).toContain('aria-disabled="true"');
    expect(out).not.toContain('disabled=""');
    const id = /aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`<span id="${id}" class="m-sr">Needs a manager</span>`);
  });

  it('disabled buttons without a reason use the native disabled state', () => {
    const out = html(<Button disabled>Approve</Button>);
    expect(out).toContain('disabled=""');
    expect(out).not.toContain('aria-describedby');
  });

  it('link buttons render an anchor; disabled links lose their href', () => {
    expect(html(<Button href="/app/approvals">Review</Button>)).toContain('<a href="/app/approvals"');
    const disabled = html(
      <Button href="/x" disabled>
        Review
      </Button>,
    );
    expect(disabled).not.toContain('href=');
    expect(disabled).toContain('aria-disabled="true"');
  });
});

describe('status', () => {
  it.each(['accent', 'warn', 'crit', 'ok', 'info', 'muted'] as const)('chip tone %s', (tone) => {
    expect(html(<Chip tone={tone}>Text</Chip>)).toContain(`m-chip m-chip--${tone}`);
  });

  it('chip dot is decorative', () => {
    expect(
      html(
        <Chip tone="ok" dot>
          Working
        </Chip>,
      ),
    ).toContain('<i aria-hidden="true"></i>Working');
  });

  it('icon tiles are decorative unless labelled; large size', () => {
    expect(html(<IconTile tone="accent">x</IconTile>)).toContain('aria-hidden="true"');
    const labelled = html(
      <IconTile tone="warn" size="lg" label="Mismatch">
        x
      </IconTile>,
    );
    expect(labelled).toContain('m-tile m-tile--warn m-tile--lg');
    expect(labelled).toContain('role="img" aria-label="Mismatch"');
  });

  it.each(['pass', 'warn', 'fail'] as const)('check line %s has an icon and a text status', (status) => {
    const out = html(<CheckLine status={status}>Rates still valid</CheckLine>);
    expect(out).toContain(`m-check m-check--${status}`);
    expect(out).toContain('<svg');
    expect(out).toContain('class="m-sr"');
  });

  it('renders one icon per crew role', () => {
    expect(html(<CrewIcon role="pricing_officer" />)).toContain('lucide-tag');
    expect(html(<CrewIcon role="documentation_officer" />)).toContain('lucide-file-text');
  });
});

describe('data display', () => {
  it('stat shows label, value, delta and note', () => {
    const out = html(
      <Stat
        label="Quote requests"
        value="23"
        delta={{ text: '+9% vs September', direction: 'up' }}
        note="median 12 min"
      />,
    );
    expect(out).toContain('m-stat-label');
    expect(out).toContain('<span class="m-stat-value">23</span>');
    expect(out).toContain('m-delta-up');
  });

  it('progress is an accessible progressbar and clamps', () => {
    const out = html(<Progress value={140} label="Drafts approved without edits" />);
    expect(out).toContain('role="progressbar"');
    expect(out).toContain('aria-valuenow="100"');
    expect(out).toContain('width:100%');
    expect(html(<Progress value={86} thin label="x" />)).toContain('m-track m-track--thin');
  });

  it('list rows: selected state, actions, and link rows', () => {
    const out = html(
      <ListRow
        title="Quote ready"
        meta="Pricing Officer · 4 min ago"
        desc="best AED 5,816"
        selected
        actions={<button type="button">Review</button>}
      />,
    );
    expect(out).toContain('m-row is-on');
    expect(out).toContain('m-row-actions');
    expect(html(<ListRow title="x" href="/a" />)).toContain('<a class="m-row" href="/a"');
  });

  it('data table has a caption, scoped headers, right-aligned numbers and an empty row', () => {
    const columns = [
      { key: 'ref', header: 'Shipment', render: (r: { ref: string; docs: number }) => r.ref },
      {
        key: 'docs',
        header: 'Docs',
        align: 'right' as const,
        render: (r: { ref: string; docs: number }) => r.docs,
      },
    ];
    const out = html(
      <DataTable
        caption="Shipments"
        columns={columns}
        rows={[{ ref: 'KCS-10318', docs: 5 }]}
        rowKey={(r) => r.ref}
      />,
    );
    expect(out).toContain('m-tablewrap');
    expect(out).toContain('<caption class="m-sr">Shipments</caption>');
    expect(out).toContain('<th scope="col" class="m-right">Docs</th>');
    expect(out).toContain('class="m-right m-num"');
    const empty = html(
      <DataTable caption="x" columns={columns} rows={[]} rowKey={(r) => r.ref} empty="No shipments yet." />,
    );
    expect(empty).toContain('colSpan="2"');
    expect(empty).toContain('No shipments yet.');
  });

  it('fields render as a definition list with tones', () => {
    const out = html(
      <FieldGrid>
        <Field label="Chargeable" value="480 kg" tone="accent" />
        <Field label="Gross weight" value="420 kg" tone="warn" hint="Check this value" />
      </FieldGrid>,
    );
    expect(out).toContain('<dl class="m-fields"');
    expect(out).toContain('m-field-value m-field-value--accent');
    expect(out).toContain('m-field m-field--warn');
    expect(out).toContain('Check this value');
  });

  it('timeline marks done/now and omits the line on the last item', () => {
    const out = html(
      <Timeline
        items={[
          { id: 1, title: 'Pricing Officer drafted Q-1194', meta: '09:42', state: 'now' },
          { id: 2, title: 'Operations Coordinator linked 14 emails', meta: '09:40', state: 'done' },
        ]}
      />,
    );
    expect(out).toContain('m-tl-dot is-now');
    expect(out).toContain('m-tl-dot is-done');
    expect(out.match(/m-tl-line/g)).toHaveLength(1);
  });
});

describe('forms', () => {
  it('label describes the control with its help or error, outside the accessible name', () => {
    const withHelp = html(
      <Label label="Default margin" help="Markup on cost">
        <InputWithSuffix suffix="%" defaultValue="14" />
      </Label>,
    );
    const helpId = /aria-describedby="([^"]+)"/.exec(withHelp)?.[1];
    expect(withHelp).toContain(`id="${helpId}"`);
    expect(withHelp).toMatch(/<\/label><span class="m-field-help"/);
    const withError = html(
      <Label label="Minimum margin" error="Must be between 0 and 100">
        <Input defaultValue="-2" />
      </Label>,
    );
    expect(withError).toContain('aria-invalid="true"');
    expect(withError).toMatch(/<\/label><span class="m-field-error" id="[^"]+" role="alert">/);
  });

  it('label wraps text and control; errors are announced', () => {
    const out = html(
      <Label label="Default margin" error="Must be at least 0">
        <InputWithSuffix suffix="%" defaultValue="14" />
      </Label>,
    );
    expect(out).toContain('<div class="m-label">');
    expect(out).toContain('m-suffix');
    expect(out).toContain('role="alert"');
  });

  it('select renders options and placeholder; textarea is dir=auto', () => {
    const out = html(<Select options={[{ value: 'sea', label: 'Sea' }]} placeholder="Any" />);
    expect(out).toContain('class="m-select"');
    expect(out).toContain('<option value="">Any</option>');
    expect(html(<Textarea defaultValue="مرحبا" />)).toContain('dir="auto"');
  });
});

describe('controls (server render)', () => {
  it('switch is a button with role=switch and aria-checked', () => {
    const out = html(<Switch label="Every quote to a customer" defaultChecked />);
    expect(out).toContain('role="switch"');
    expect(out).toContain('aria-checked="true"');
    expect(out).toContain('m-toggle is-on');
    expect(out).toContain('aria-label="Every quote to a customer"');
  });

  it('segmented renders links with aria-current or buttons with aria-pressed', () => {
    const links = html(
      <Segmented
        label="Period"
        value="today"
        options={[
          { value: 'today', label: 'Today', href: '?p=today' },
          { value: 'week', label: 'Week', href: '?p=week' },
        ]}
      />,
    );
    expect(links).toContain('class="m-seg" role="group" aria-label="Period"');
    expect(links).toContain('class="is-on" aria-current="true"');
    const buttons = html(
      <Segmented
        label="Period"
        value="week"
        fullWidth
        options={[
          { value: 'today', label: 'Today' },
          { value: 'week', label: 'Week' },
        ]}
      />,
    );
    expect(buttons).toContain('class="mm-seg"');
    expect(buttons).toContain('aria-pressed="true"');
  });

  it('link tabs use aria-current; button tabs use the tablist pattern', () => {
    const nav = html(
      <Tabs
        label="Crew member"
        value="overview"
        items={[
          { id: 'overview', label: 'Overview', href: '/a' },
          { id: 'rules', label: 'Rules it follows', href: '/b' },
        ]}
      />,
    );
    expect(nav).toContain('<nav class="m-tabs" aria-label="Crew member">');
    expect(nav).toContain('class="m-tab is-on" aria-current="page"');
    const list = html(
      <Tabs
        label="x"
        value="a"
        items={[
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ]}
      />,
    );
    expect(list).toContain('role="tablist"');
    expect(list).toContain('aria-selected="true"');
    expect(list).toContain('tabindex="-1"');
  });
});

describe('phone shell', () => {
  it('top bar shows the logo on top-level screens and a back button on details', () => {
    expect(html(<MobileTopBar title="Mission Control" subtitle="Khaleej Cargo Services" />)).toContain(
      'm-logo',
    );
    const detail = html(
      <MobileTopBar title="KCS-10318" back={{ href: '/app/shipments', label: 'Back to shipments' }} />,
    );
    expect(detail).toContain('aria-label="Back to shipments"');
    expect(detail).not.toContain('m-logo');
  });

  it('tab bar marks the active tab and shows the badge', () => {
    const out = html(
      <TabBar
        items={[
          { label: 'Home', href: '/app', icon: <span />, active: true },
          { label: 'Approvals', href: '/app/approvals', icon: <span />, badge: 7 },
        ]}
      />,
    );
    expect(out).toContain('class="mm-tabbtn is-on" href="/app" aria-current="page"');
    expect(out).toContain('<span class="mm-badge" aria-label="7 pending">7</span>');
  });

  it('list items: link with chevron, or inline actions', () => {
    const link = html(<MobileListItem title="Weight mismatch on draft B/L" href="/app/checks/1" />);
    expect(link).toContain('<a class="mm-item" href="/app/checks/1">');
    expect(link).toContain('mm-chevron');
    const withActions = html(
      <MobileListItem title="Quote" selected actions={<button type="button">Approve</button>} />,
    );
    expect(withActions).toContain('mm-item is-on');
    expect(withActions).toContain('mm-actions');
  });

  it('filter chips, grouped cells, key/values and the sticky action bar', () => {
    expect(
      html(
        <FilterChips
          label="Filter"
          items={[{ label: 'Needs attention', count: 4, href: '?a=1', active: true }]}
        />,
      ),
    ).toContain('mm-filter is-on');
    expect(
      html(
        <GroupedList>
          <Cell title="Quotes" href="/app/quotes" />
        </GroupedList>,
      ),
    ).toContain('<a class="mm-cell" href="/app/quotes">');
    expect(html(<KeyValue label="B/L" value="MEDU7724519" />)).toContain('<b>MEDU7724519</b>');
    expect(
      html(
        <StickyActionBar>
          <button type="button">Send chase</button>
        </StickyActionBar>,
      ),
    ).toContain('class="mm-actionbar" role="group"');
  });
});

describe('states and responsive wrappers', () => {
  it('empty and error states', () => {
    expect(
      html(<EmptyState>No approvals waiting. Your crew will post new drafts here.</EmptyState>),
    ).toContain('m-state-text');
    const err = html(<ErrorState traceCode="MR-7K2Q-9XH4">The shipments list failed to load.</ErrorState>);
    expect(err).toContain('role="alert"');
    expect(err).toContain('MR-7K2Q-9XH4');
  });

  it('loading rows are a status region of skeletons', () => {
    const out = html(<LoadingRows rows={3} />);
    expect(out).toContain('role="status"');
    expect(out.match(/m-skeleton/g)).toHaveLength(3);
  });

  it('responsive wrappers use the only-desktop / only-mobile classes', () => {
    expect(html(<DesktopOnly>a</DesktopOnly>)).toBe('<div class="only-desktop">a</div>');
    expect(html(<MobileOnly>a</MobileOnly>)).toBe('<div class="only-mobile">a</div>');
  });

  it('cards: padding, glow and header', () => {
    expect(html(<Card glow>x</Card>)).toContain('class="m-card m-pad m-glow"');
    expect(html(<Card padded={false}>x</Card>)).toContain('class="m-card"');
    expect(
      html(<CardHeader title="Live crew activity" action={<a href="/app/crew">Your crew</a>} />),
    ).toContain('<h2 class="m-h2">Live crew activity</h2>');
  });
});
