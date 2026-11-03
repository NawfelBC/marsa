import { canManageTeam } from '@marsa/core/roles';
import {
  AppShell,
  DesktopOnly,
  IconButton,
  MobileBody,
  MobileOnly,
  MobileShell,
  MobileTopBar,
  SideNav,
  SidePanel,
  SideUser,
  StickyActionBar,
  TAB_ICON_PROPS,
  TOP_ICON_PROPS,
  type NavItem,
} from '@marsa/ui';
import {
  Activity,
  Bell,
  ChartColumn,
  ChevronLeft,
  CircleCheck,
  CircleHelp,
  Ellipsis,
  FileStack,
  House,
  Inbox,
  LayoutGrid,
  Map as MapIcon,
  MessageCircleQuestion,
  Package,
  ReceiptText,
  Search,
  SlidersHorizontal,
  Tag,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { isOfflineDemo } from '@/lib/ai';
import { requestTheme } from '@/lib/theme';
import { shellData } from './data';
import { navEntries, type NavEntry, type NavKey } from './nav';
import { NavTabBar, type TabScreen } from './nav-tab-bar';
import { SearchButton, type PaletteAction, type PaletteLink } from './search-palette';
import { AccountMenu, CompanyMenu, ThemeSwitch } from './sidebar';

const NAV_ICON: Record<NavEntry['key'], LucideIcon> = {
  home: House,
  approvals: CircleCheck,
  inbox: Inbox,
  shipments: Package,
  quotes: Tag,
  tenders: FileStack,
  invoices: ReceiptText,
  customers: Users,
  crew: LayoutGrid,
  live: Activity,
  map: MapIcon,
  results: TrendingUp,
  ask: MessageCircleQuestion,
  reports: ChartColumn,
};

const NAV_KEYWORDS: Partial<Record<NavKey, string>> = {
  home: 'dashboard today',
  approvals: 'decisions pending drafts',
  inbox: 'emails messages whatsapp mail',
  shipments: 'bookings containers jobs',
  quotes: 'pricing rfq',
  invoices: 'supplier bills payables',
  customers: 'companies clients accounts',
  crew: 'ai agents team',
  reports: 'weekly results',
};

const NAV_ICON_PROPS = { size: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;

export interface MobileScreen {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Detail screens: a back button instead of the logo, and no tab bar. */
  back?: { href: string; label: string };
  /** Keeps the tab bar under a back button (screens reached from More, such as Reports), with More lit. */
  tabBar?: boolean;
  actions?: ReactNode;
  body: ReactNode;
  /** Detail screens: the main decision, sticky at the bottom (replaces the tab bar). */
  actionBar?: ReactNode;
  /** A 14 px rhythm for lists that open with filters. */
  dense?: boolean;
  /** The body's own class (Home's 12 px rhythm). */
  bodyClassName?: string;
  /** Replaces the title bar (PhoneSearch: the search field and Cancel). */
  topBar?: ReactNode;
}

/**
 * One app screen, both layouts (design/IMPLEMENTATION.md §3): from 768 px the sidebar and the main panel,
 * below it the phone's top bar, body and tab bar.
 */
export async function AppScreen(
  props:
    | {
        active: NavKey | null;
        /** Rules and settings pages: the sidebar's Settings entry is lit. */
        settings?: boolean;
        desktop: ReactNode;
        mobile: MobileScreen;
        /** A modifier for the main panel (`flush` for split views that draw their own padding). */
        mainClassName?: string;
        shared?: never;
      }
    | {
        active: NavKey | null;
        settings?: boolean;
        /** One copy of the content for both widths (screens with forms, so fields are never duplicated). */
        shared: ReactNode;
        mobile: Omit<MobileScreen, 'body' | 'actionBar'>;
        mainClassName?: string;
        desktop?: never;
      },
) {
  const { active, mobile } = props;
  const [{ user, tenant, rules, pending, unread, activeShipments, invoicesToReview, crew, working }, theme] =
    await Promise.all([shellData(), requestTheme()]);
  const pendingCount = pending.length;
  const entries = navEntries(tenant.package);
  const notes: Partial<Record<NavKey, string>> = {
    shipments: activeShipments > 0 ? activeShipments.toLocaleString('en-US') : undefined,
    invoices: invoicesToReview > 0 ? invoicesToReview.toLocaleString('en-US') : undefined,
    crew: crew.working > 0 ? `${crew.working} working` : undefined,
  };
  const item = (e: NavEntry): NavItem => {
    const Icon = NAV_ICON[e.key];
    return {
      key: e.key,
      label: e.label,
      href: e.href,
      icon: <Icon {...NAV_ICON_PROPS} />,
      active: e.key === active,
      ...(e.key === 'approvals'
        ? { count: pendingCount, countLabel: `${pendingCount} waiting for you` }
        : {}),
      note: notes[e.key],
      ...(e.key === 'live' && working ? { pulse: 'crew working' } : {}),
    };
  };
  const group = (g: NavEntry['group']) => entries.filter((e) => e.group === g).map(item);
  const support = rules.operator.whatsappSupportNumber;
  const footLinks: NavItem[] = [
    {
      key: 'settings',
      label: 'Settings',
      // The first section, in the frame with the section list (/app/settings is the phone's menu).
      href: '/app/settings/profile',
      icon: <SlidersHorizontal {...NAV_ICON_PROPS} />,
      active: active === 'settings' || props.settings === true,
    },
    ...(support
      ? [
          {
            key: 'help',
            label: 'Help',
            href: `https://wa.me/${support.replace(/\D/g, '')}`,
            icon: <CircleHelp {...NAV_ICON_PROPS} />,
          },
        ]
      : []),
  ];

  // The palette's "Go to" list: every sidebar entry, then the screens reached from menus.
  const links: PaletteLink[] = [
    ...entries.map((e) => ({
      label: e.label,
      href: e.href,
      keywords: NAV_KEYWORDS[e.key],
      meta:
        e.key === 'approvals' && pendingCount > 0
          ? `${pendingCount} waiting`
          : e.key === 'shipments' && activeShipments > 0
            ? `${activeShipments.toLocaleString('en-US')} active`
            : e.key === 'invoices' && invoicesToReview > 0
              ? `${invoicesToReview.toLocaleString('en-US')} to review`
              : undefined,
    })),
    { label: 'Notifications', href: '/app/notifications', keywords: 'alerts bell' },
    { label: 'Pricing rules', href: '/app/settings/pricing', keywords: 'settings margin markup rates' },
    { label: 'Rate sheets', href: '/app/settings/rate-sheets', keywords: 'settings tariffs carrier rates' },
    {
      label: 'Partners',
      href: '/app/settings/partners',
      keywords: 'settings agents overseas rate requests procurement',
    },
    { label: 'Approval limits', href: '/app/settings/approvals', keywords: 'settings policies' },
    {
      label: 'Connections',
      href: '/app/settings/connections',
      keywords: 'settings integrations email whatsapp',
    },
    ...(canManageTeam(user)
      ? [{ label: 'Team', href: '/app/settings/team', keywords: 'settings users invite people' }]
      : []),
    { label: 'Your profile', href: '/app/settings/profile', keywords: 'settings account password' },
  ];
  const actions: PaletteAction[] = [
    ...(entries.some((e) => e.key === 'quotes')
      ? [{ label: 'New quote', href: '/app/quotes/new', key: 'Q' }]
      : []),
    { label: 'New shipment', href: '/app/shipments/new', key: 'S' },
  ];

  const sidebar = (
    <>
      <div className="side-top">
        <CompanyMenu name={tenant.name} canManageTeam={canManageTeam(user)} />
        <IconButton
          href="/app/notifications"
          label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          icon={<Bell {...NAV_ICON_PROPS} />}
          dot={unread > 0}
        />
      </div>
      <SearchButton links={links} actions={actions} scope={`${user.id}:${tenant.id}`} />
      <nav className="side-groups" aria-label="Main">
        <SideNav grouped label="Today" items={group('main')} />
        <SideNav grouped label="Work" title="Work" items={group('work')} />
        <SideNav grouped label="Your crew" title="Your crew" items={group('crew')} />
      </nav>
      <div className="side-foot">
        <SideNav label="Account" items={footLinks} />
        <SideUser
          initials={user.initials}
          name={user.name}
          role={user.title}
          menu={(row) => (
            <AccountMenu
              row={row}
              name={user.name}
              sub={[user.title, user.tenantName].filter(Boolean).join(' · ')}
              offlineDemo={user.operator !== null && isOfflineDemo(tenant)}
            />
          )}
          tools={<ThemeSwitch initial={theme} />}
        />
      </div>
    </>
  );

  const tabs = [
    { key: 'home', label: 'Home', href: '/app', icon: <House {...TAB_ICON_PROPS} /> },
    {
      key: 'approvals',
      label: 'Approvals',
      href: '/app/approvals',
      icon: <CircleCheck {...TAB_ICON_PROPS} />,
      badge: pendingCount,
    },
    { key: 'shipments', label: 'Shipments', href: '/app/shipments', icon: <Package {...TAB_ICON_PROPS} /> },
    { key: 'invoices', label: 'Invoices', href: '/app/invoices', icon: <ReceiptText {...TAB_ICON_PROPS} /> },
    { key: 'more', label: 'More', href: '/app/more', icon: <Ellipsis {...TAB_ICON_PROPS} /> },
  ].map(({ key, ...rest }) => ({
    key,
    ...rest,
    active:
      key === active ||
      (key === 'more' &&
        Boolean(mobile.tabBar) &&
        !['home', 'approvals', 'shipments', 'invoices'].includes(active ?? '')),
  }));
  // Each tab's screen as it first appears on a tap, before its data (NavTabBar). The titles are the ones
  // the pages set; e2e/instant-tabs.spec.ts keeps them in step.
  const tabScreens: Record<string, TabScreen> = {
    home: { title: tenant.name, brand: true, shape: 'home', actions: true },
    approvals: { title: 'Approvals', shape: 'list', actions: true },
    shipments: { title: 'Shipments', shape: 'search' },
    invoices: { title: 'Supplier invoices', shape: 'segmented', actions: true },
    more: { title: 'More', shape: 'menu' },
  };

  const detail = Boolean(mobile.back && !mobile.tabBar);
  const topActions = (
    <>
      <IconButton touch href="/app/search" label="Search" icon={<Search {...TOP_ICON_PROPS} />} />
      <IconButton
        touch
        href="/app/notifications"
        label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        icon={<Bell {...TOP_ICON_PROPS} strokeWidth={1.7} />}
        dot={unread > 0}
      />
    </>
  );
  // The same buttons drawn as icons only, for the loading outline (nothing in it can be pressed).
  const outlineActions = (
    <>
      <span className="ib">
        <Search {...TOP_ICON_PROPS} />
      </span>
      <span className="ib">
        <Bell {...TOP_ICON_PROPS} strokeWidth={1.7} />
        {unread > 0 ? <span className="dot" /> : null}
      </span>
    </>
  );
  const tabBar = <NavTabBar items={tabs} screens={tabScreens} actions={outlineActions} />;
  const mobileTop = mobile.topBar ?? (
    <MobileTopBar
      title={mobile.title}
      subtitle={mobile.subtitle}
      brand={active === 'home'}
      back={
        mobile.back
          ? { ...mobile.back, icon: <ChevronLeft size={20} strokeWidth={2} aria-hidden /> }
          : undefined
      }
      actions={
        mobile.actions ??
        // Top-level phone screens carry search and the bell (PhoneHome); detail screens a back button.
        (detail ? undefined : topActions)
      }
    />
  );

  if (props.shared !== undefined) {
    return (
      <div className="app shell shared">
        <a className="skip" href="#main">
          Skip to content
        </a>
        <SidePanel>{sidebar}</SidePanel>
        <div style={{ flex: 1, minWidth: 0 }}>
          <MobileOnly>{mobileTop}</MobileOnly>
          <main id="main" className={['main-panel', props.mainClassName].filter(Boolean).join(' ')}>
            {props.shared}
          </main>
          {detail ? null : <MobileOnly>{tabBar}</MobileOnly>}
        </div>
      </div>
    );
  }

  const fullMobile = props.mobile as MobileScreen;
  return (
    <>
      <DesktopOnly>
        <AppShell sidebar={sidebar} mainClassName={props.mainClassName}>
          {props.desktop}
        </AppShell>
      </DesktopOnly>
      <MobileOnly>
        <MobileShell>
          {mobileTop}
          <MobileBody detail={detail} dense={fullMobile.dense} className={fullMobile.bodyClassName}>
            {fullMobile.body}
            {/* Fixed to the bottom, but inside the main landmark so its decision is part of the page. */}
            {fullMobile.actionBar ? <StickyActionBar>{fullMobile.actionBar}</StickyActionBar> : null}
          </MobileBody>
          {fullMobile.actionBar || detail ? null : tabBar}
        </MobileShell>
      </MobileOnly>
    </>
  );
}
