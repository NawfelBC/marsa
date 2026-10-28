import { agoLabel } from '@marsa/core/metrics';
import { canManageTeam } from '@marsa/core/roles';
import {
  AppPage,
  Brand,
  DesktopOnly,
  MobileBody,
  MobileIconButton,
  MobileOnly,
  MobileShell,
  MobileTopBar,
  PillNav,
  SettingsButton,
  StickyActionBar,
  TAB_ICON_PROPS,
  TabBar,
  TopBar,
} from '@marsa/ui/legacy';
import { Box, CircleCheck, Ellipsis, House, ReceiptText, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { isOfflineDemo } from '@/lib/ai';
import { shellData } from './data';
import { AvatarMenu, NotificationsMenu } from './menus';
import { SearchBox, type PaletteLink } from './search-palette';
import { navEntries, type NavKey } from './nav';

const NAV_KEYWORDS: Partial<Record<NavKey, string>> = {
  home: 'home dashboard today',
  approvals: 'decisions pending drafts',
  shipments: 'bookings containers jobs',
  quotes: 'pricing rfq',
  invoices: 'supplier bills payables',
  crew: 'ai agents team',
  reports: 'weekly results',
};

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
}

/**
 * One app screen, both layouts (B4): the desktop top bar with the pill navigation and tools above the
 * desktop content, and the phone top bar, body and tab bar around the mobile content (02 §2.3).
 */
export async function AppScreen(
  props:
    | {
        active: NavKey | null;
        /** Rules and settings pages: the top bar's settings button is lit. */
        settings?: boolean;
        desktop: ReactNode;
        mobile: MobileScreen;
        shared?: never;
      }
    | {
        active: NavKey | null;
        settings?: boolean;
        /** One copy of the content for both widths (screens with forms, so fields are never duplicated). */
        shared: ReactNode;
        mobile: Omit<MobileScreen, 'body' | 'actionBar'>;
        desktop?: never;
      },
) {
  const { active, mobile } = props;
  const { user, tenant, pending, unread, notifications, now } = await shellData();
  const pendingCount = pending.length;
  const nav = navEntries(tenant.package).map((e) => ({
    label: e.label,
    href: e.href,
    active: e.key === active,
    ...(e.key === 'approvals' ? { count: pendingCount, countLabel: `${pendingCount} waiting for you` } : {}),
  }));
  // The palette's "Go to" list: every pill, then the screens reached from menus.
  const links: PaletteLink[] = [
    ...navEntries(tenant.package).map((e) => ({
      label: e.label,
      href: e.href,
      keywords: NAV_KEYWORDS[e.key],
    })),
    { label: 'Inbox', href: '/app/inbox', keywords: 'emails messages whatsapp mail' },
    { label: 'Customers', href: '/app/customers', keywords: 'companies clients accounts' },
    { label: 'Notifications', href: '/app/notifications', keywords: 'alerts bell' },
    { label: 'Pricing rules', href: '/app/settings/pricing', keywords: 'settings margin markup rates' },
    { label: 'Rate sheets', href: '/app/settings/rate-sheets', keywords: 'settings tariffs carrier rates' },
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
  const tabs = [
    { key: 'home', label: 'Home', href: '/app', icon: <House {...TAB_ICON_PROPS} /> },
    {
      key: 'approvals',
      label: 'Approvals',
      href: '/app/approvals',
      icon: <CircleCheck {...TAB_ICON_PROPS} />,
      badge: pendingCount,
    },
    { key: 'shipments', label: 'Shipments', href: '/app/shipments', icon: <Box {...TAB_ICON_PROPS} /> },
    { key: 'invoices', label: 'Invoices', href: '/app/invoices', icon: <ReceiptText {...TAB_ICON_PROPS} /> },
    { key: 'more', label: 'More', href: '/app/more', icon: <Ellipsis {...TAB_ICON_PROPS} /> },
  ].map(({ key, ...item }) => ({
    ...item,
    active:
      key === active ||
      (key === 'more' &&
        Boolean(mobile.tabBar) &&
        !['home', 'approvals', 'shipments', 'invoices'].includes(active ?? '')),
  }));

  const topBar = (
    <TopBar
      brand={<Brand href="/app" />}
      nav={<PillNav items={nav} />}
      tools={
        <>
          <SearchBox links={links} />
          <NotificationsMenu
            unread={unread}
            items={notifications.map((n) => ({
              id: n.id,
              title: n.title,
              body: n.body,
              link: n.link,
              age: agoLabel(n.createdAt, now),
              read: n.readAt !== null,
            }))}
          />
          <SettingsButton href="/app/settings/pricing" active={props.settings === true} />
          <AvatarMenu
            initials={user.initials}
            name={user.name}
            title={user.title}
            tenantName={user.tenantName}
            canManageTeam={canManageTeam(user)}
            offlineDemo={user.operator !== null && isOfflineDemo(tenant)}
          />
        </>
      }
    />
  );
  const mobileTop = (
    <MobileTopBar
      title={mobile.title}
      subtitle={mobile.subtitle}
      back={mobile.back}
      actions={
        mobile.actions ??
        // Top-level phone screens carry the search button (Crew mockup); detail screens have a back button.
        (mobile.back && !mobile.tabBar ? undefined : (
          <MobileIconButton
            label="Search"
            href="/app/search"
            icon={<Search {...TAB_ICON_PROPS} size={18} />}
          />
        ))
      }
    />
  );

  if (props.shared !== undefined) {
    return (
      <div className="m-page m-page--shared">
        <div className="m-wrap">
          <DesktopOnly>{topBar}</DesktopOnly>
          <MobileOnly>{mobileTop}</MobileOnly>
          <main className="m-stack" style={{ gap: 24 }}>
            {props.shared}
          </main>
        </div>
        {mobile.back && !mobile.tabBar ? null : (
          <MobileOnly>
            <TabBar items={tabs} />
          </MobileOnly>
        )}
      </div>
    );
  }

  const fullMobile = props.mobile as MobileScreen;
  return (
    <>
      <DesktopOnly>
        <AppPage>
          {topBar}
          <main className="m-stack" style={{ gap: 24 }}>
            {props.desktop}
          </main>
        </AppPage>
      </DesktopOnly>
      <MobileOnly>
        <MobileShell>
          {mobileTop}
          <MobileBody>{fullMobile.body}</MobileBody>
          {fullMobile.actionBar ? (
            <StickyActionBar>{fullMobile.actionBar}</StickyActionBar>
          ) : mobile.back && !mobile.tabBar ? null : (
            <TabBar items={tabs} />
          )}
        </MobileShell>
      </MobileOnly>
    </>
  );
}
