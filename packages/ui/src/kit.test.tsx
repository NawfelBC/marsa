// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './button';
import {
  CheckLine,
  CheckList,
  DataTable,
  Fact,
  FactsStrip,
  KeyValue,
  ListRow,
  ProgressSteps,
  Timeline,
} from './data';
import { InputWithSuffix, Label, SearchField } from './forms';
import { MobileScreenSkeleton, MobileTopBar, StickyActionBar, TabBar } from './mobile';
import { Segmented } from './segmented';
import { SideNav } from './shell';
import { EmptyState, ErrorState, Notice } from './states';
import { Badge, CountBadge, StatusDot } from './status';
import { PageHeader, Section } from './surfaces';
import { Tabs } from './tabs';

afterEach(() => cleanup());

describe('buttons', () => {
  it('renders the variant and size classes, and a link when given href', () => {
    render(
      <>
        <Button variant="primary">Approve and send</Button>
        <Button href="/app/quotes/new" size="sm">
          New quote
        </Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Approve and send' }).className).toBe('btn btn-primary');
    expect(screen.getByRole('link', { name: 'New quote' }).className).toBe('btn btn-secondary btn-sm');
  });

  it('keeps a disabled button with a reason focusable and explained', () => {
    const onClick = vi.fn();
    render(
      <Button disabled disabledReason="Needs a manager" onClick={onClick}>
        Approve
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Approve' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByText('Needs a manager').id).toBe(button.getAttribute('aria-describedby'));
  });

  it('names an icon button and shows its dot', () => {
    render(<IconButton label="Notifications, 3 unread" icon={<svg />} dot href="/app/notifications" />);
    const link = screen.getByRole('link', { name: 'Notifications, 3 unread' });
    expect(link.querySelector('.dot')).not.toBeNull();
  });
});

describe('status', () => {
  it('colours only the dot except for blocking problems', () => {
    render(
      <>
        <StatusDot tone="warn">Mismatch</StatusDot>
        <StatusDot tone="crit">Invoice missing</StatusDot>
        <Badge tone="ok">Done</Badge>
      </>,
    );
    expect(screen.getByText('Mismatch').className).toBe('st c-warn');
    expect(screen.getByText('Invoice missing').className).toBe('st c-crit');
    expect(screen.getByText('Done').className).toBe('badge b-ok');
  });

  it('hides a zero count and says what a count means', () => {
    const { container, rerender } = render(<CountBadge count={0} />);
    expect(container.textContent).toBe('');
    rerender(<CountBadge count={7} label="7 waiting for you" />);
    expect(container.textContent).toBe('7, 7 waiting for you');
  });
});

describe('shell', () => {
  const items = [
    { key: 'home', label: 'Home', href: '/app', icon: <svg />, active: true },
    {
      key: 'approvals',
      label: 'Approvals',
      href: '/app/approvals',
      icon: <svg />,
      count: 7,
      countLabel: '7 waiting for you',
    },
    { key: 'shipments', label: 'Shipments', href: '/app/shipments', icon: <svg />, note: '142' },
  ];

  it('marks the current page and reads the count', () => {
    render(<SideNav label="Main" items={items} />);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('link', { name: /^Approvals.*7 waiting for you$/ })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: 'Shipments 142' })).toBeTruthy();
  });

  it('is a labelled group inside a larger navigation', () => {
    render(<SideNav grouped label="Work" title="Work" items={items} />);
    expect(screen.getByRole('group', { name: 'Work' })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('phone: tab badge, back button and the action group', () => {
    render(
      <>
        <MobileTopBar
          title="Quote Q-1194"
          subtitle="1 of 7"
          back={{ href: '/app/approvals', label: 'Back to approvals', icon: <svg /> }}
        />
        <TabBar
          items={[
            {
              key: 'approvals',
              label: 'Approvals',
              href: '/app/approvals',
              icon: <svg />,
              badge: 7,
              active: true,
            },
          ]}
        />
        <StickyActionBar>
          <button type="button">Approve and send</button>
        </StickyActionBar>
      </>,
    );
    expect(screen.getByRole('link', { name: 'Back to approvals' }).getAttribute('href')).toBe(
      '/app/approvals',
    );
    const tab = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link');
    expect(tab.getAttribute('aria-current')).toBe('page');
    expect(tab.textContent).toContain('7 waiting');
    expect(within(screen.getByRole('group', { name: 'Actions' })).getByRole('button')).toBeTruthy();
  });

  it('phone: a tapped tab lights at once while the page shown keeps aria-current', () => {
    const tab = (key: string, active = false) => ({
      key,
      label: key,
      href: `/app/${key}`,
      icon: <svg />,
      active,
    });
    render(<TabBar items={[tab('home', true), tab('approvals')]} pendingKey="approvals" />);
    const [home, approvals] = within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link');
    expect(approvals!.className).toContain('on');
    expect(approvals!.getAttribute('aria-current')).toBeNull();
    expect(home!.className).not.toContain('on');
    expect(home!.getAttribute('aria-current')).toBe('page');
  });

  it('phone: a loading screen shows its title and says what is loading', () => {
    for (const shape of ['home', 'menu', 'list', 'search', 'segmented'] as const) {
      const { container, unmount } = render(
        <MobileScreenSkeleton
          title="Supplier invoices"
          shape={shape}
          label="Invoices"
          actions={<a href="/app/search">Search</a>}
        />,
      );
      expect(screen.getByRole('banner').textContent).toContain('Supplier invoices');
      expect(screen.getByRole('status').textContent).toBe('Loading Invoices');
      expect(screen.getByRole('link', { name: 'Search' })).toBeTruthy();
      // The grey blocks are hidden from screen readers; only the status speaks.
      expect(container.querySelector('.skel-screen')!.getAttribute('aria-hidden')).toBe('true');
      expect(container.querySelectorAll('.skel').length).toBeGreaterThan(4);
      unmount();
    }
  });
});

describe('page structure', () => {
  it('names a section by its title and shows its count and action', () => {
    render(
      <Section title="Waiting for you" count={7} action={<a href="/app/approvals">All approvals</a>}>
        <p>rows</p>
      </Section>,
    );
    const region = screen.getByRole('region', { name: 'Waiting for you' });
    expect(region.textContent).toContain('7');
    expect(within(region).getByRole('link', { name: 'All approvals' })).toBeTruthy();
  });

  it('puts the title in the one h1', () => {
    render(
      <PageHeader
        eyebrow="Tuesday, 27 October"
        title="Good morning, Faisal"
        actions={<button type="button">Start reviewing</button>}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Good morning, Faisal');
  });
});

describe('data', () => {
  it('captions the table, aligns money right and shows the empty state', () => {
    const columns = [
      { key: 'ref', header: 'Shipment', render: (r: { ref: string; total: string }) => r.ref, strong: true },
      {
        key: 'total',
        header: 'Total',
        align: 'right' as const,
        render: (r: { ref: string; total: string }) => r.total,
      },
    ];
    const { rerender } = render(
      <DataTable
        caption="Shipments"
        columns={columns}
        rows={[{ ref: 'KCS-10318', total: 'AED 5,816' }]}
        rowKey={(r) => r.ref}
      />,
    );
    const table = screen.getByRole('table', { name: 'Shipments' });
    expect(within(table).getByText('AED 5,816').className).toBe('r num');
    expect(within(table).getByText('KCS-10318').className).toBe('strong');
    rerender(
      <DataTable
        caption="Shipments"
        columns={columns}
        rows={[]}
        rowKey={(r) => r.ref}
        empty="No shipments yet"
      />,
    );
    expect(screen.getByText('No shipments yet')).toBeTruthy();
  });

  it('renders a row as a link with its age and action', () => {
    render(<ListRow href="/app/approvals/1" title="Quote ready" meta="Al Majid Trading" age="4 min" />);
    const link = screen.getByRole('link');
    expect(link.textContent).toBe('Quote readyAl Majid Trading4 min');
  });

  it('pairs facts and key values as terms and definitions', () => {
    render(
      <>
        <FactsStrip variant="text">
          <Fact label="Chargeable" value="480 kg" />
        </FactsStrip>
        <KeyValue items={[{ label: 'Terms', value: '30 days' }]} />
      </>,
    );
    expect(screen.getByText('Chargeable').tagName).toBe('DT');
    expect(screen.getByText('480 kg').tagName).toBe('DD');
    expect(screen.getByText('30 days').tagName).toBe('DD');
  });

  it('marks the current step and orders a timeline', () => {
    render(
      <>
        <ProgressSteps
          label="Progress"
          steps={[
            { key: 'b', label: 'Booked', state: 'done' },
            { key: 's', label: 'Sailed', state: 'now' },
            { key: 'a', label: 'Arrived', state: 'todo' },
          ]}
        />
        <Timeline label="History" items={[{ id: 1, title: 'Drafted', aside: '09:42' }]} />
        <CheckList label="Checked">
          <CheckLine>Rate sheet current</CheckLine>
        </CheckList>
      </>,
    );
    const steps = within(screen.getByRole('list', { name: 'Progress' })).getAllByRole('listitem');
    expect(steps.map((s) => s.getAttribute('aria-current'))).toEqual([null, 'step', null]);
    expect(within(screen.getByRole('list', { name: 'History' })).getByText('09:42')).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Checked' })).getByText('Rate sheet current'),
    ).toBeTruthy();
  });
});

describe('forms', () => {
  it('describes a control with its help, then its error', () => {
    const { rerender } = render(
      <Label label="Minimum margin" help="Applied to every quote">
        <InputWithSuffix suffix="%" defaultValue="12" />
      </Label>,
    );
    const input = screen.getByRole('textbox', { name: 'Minimum margin' });
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Applied to every quote',
    );
    rerender(
      <Label label="Minimum margin" error="Between 0 and 100">
        <InputWithSuffix suffix="%" defaultValue="120" />
      </Label>,
    );
    expect(screen.getByRole('textbox', { name: 'Minimum margin' }).getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Between 0 and 100');
  });

  it('labels a search field', () => {
    render(<SearchField label="Search shipments" placeholder="Shipment, B/L, container" />);
    expect(screen.getByRole('searchbox', { name: 'Search shipments' })).toBeTruthy();
  });
});

describe('tabs and segments', () => {
  it('shows a view tab count and moves with the arrow keys', () => {
    const onChange = vi.fn();
    render(
      <Tabs
        label="Views"
        value="all"
        onChange={onChange}
        items={[
          { id: 'all', label: 'All', count: 142 },
          { id: 'attention', label: 'Needs attention', count: 4 },
        ]}
      />,
    );
    const all = screen.getByRole('tab', { name: 'All 142' });
    expect(all.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(all, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('attention');
  });

  it('presses one segment', () => {
    render(
      <Segmented
        label="Period"
        value="today"
        options={[
          { value: 'today', label: 'Today' },
          { value: 'week', label: 'Week' },
        ]}
      />,
    );
    expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Week' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('states', () => {
  it('empty: what will appear and the one thing to do', () => {
    render(
      <EmptyState title="No shipments yet" action={<button type="button">Connect inbox</button>}>
        They appear here.
      </EmptyState>,
    );
    expect(screen.getByText('No shipments yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect inbox' })).toBeTruthy();
  });

  it('error: plain words, the trace code and Retry', () => {
    render(
      <ErrorState
        title="This shipment didn't load"
        traceCode="7F3A-21C9"
        action={<button type="button">Retry</button>}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Trace 7F3A-21C9');
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('a blocking notice is an alert, others a status', () => {
    render(
      <>
        <Notice icon={<svg />} tone="crit" title="Outlook connection expired" />
        <Notice icon={<svg />} title="The crew is slower than usual" />
      </>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Outlook connection expired');
    expect(screen.getByRole('status').textContent).toContain('slower than usual');
  });
});
