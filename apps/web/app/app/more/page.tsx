import { isRoleInPackage } from '@marsa/core/crew';
import { calendarWeek } from '@marsa/core/metrics';
import { isoWeek, localDateString } from '@marsa/core/time';
import { Avatar, Cell } from '@marsa/ui';
import {
  Building2,
  Activity,
  ChartColumn,
  ChevronRight,
  CircleHelp,
  FileStack,
  Inbox,
  LayoutGrid,
  LogOut,
  Map as MapIcon,
  MessageCircle,
  MessageCircleQuestion,
  SlidersHorizontal,
  Tag,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import type { Metadata } from 'next';
import { requestTheme } from '@/lib/theme';
import { signOutAction } from '../../login/actions';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import { ThemeSwitch } from '../_shell/sidebar';

export const metadata: Metadata = { title: 'More' };

const icon = (Glyph: LucideIcon) => <Glyph size={20} strokeWidth={1.7} aria-hidden="true" className="i" />;

/**
 * The phone's More tab (02 §2.3, design/screens/PhoneMore): the profile, the visible Light/Dark switch,
 * the screens the tab bar has no room for, the owner's brief, help and sign out. It is a phone route; on
 * a computer it shows the same list beside the sidebar.
 */
export default async function MorePage() {
  const [{ user, tenant, rules, pending, crew, now }, theme] = await Promise.all([
    shellData(),
    requestTheme(),
  ]);
  const thisWeek = calendarWeek(now, tenant.timezone);
  const lastWeekStart = new Date(thisWeek.start.getTime() - 7 * 86_400_000);
  const week = isoWeek(localDateString(lastWeekStart, tenant.timezone)).week;
  const drafted = pending.filter((a) => a.kind === 'send_quote').length;
  const support = rules.operator.whatsappSupportNumber;
  const has = (role: Parameters<typeof isRoleInPackage>[0]) => isRoleInPackage(role, tenant.package);

  const content = (
    <div className="more">
      <h1 className="sr-only">More</h1>
      <a href="/app/settings/profile" className="group more-me">
        <span aria-hidden="true">
          <Avatar initials={user.initials} className="more-avatar" />
        </span>
        <span className="more-me-main">
          <span className="more-name">{user.name}</span>
          <span className="meta">{[user.title, tenant.name].filter(Boolean).join(' · ')}</span>
        </span>
        <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" className="chev" />
      </a>

      <section className="group more-look" aria-labelledby="more-appearance">
        <span id="more-appearance" className="more-look-h">
          Appearance
        </span>
        <ThemeSwitch initial={theme} variant="segmented" />
      </section>

      <nav className="group" aria-label="More pages">
        <Cell href="/app/live" icon={icon(Activity)} label="Live" />
        <Cell href="/app/map" icon={icon(MapIcon)} label="Map" />
        {has('pricing_officer') ? (
          <Cell
            href="/app/quotes"
            icon={icon(Tag)}
            label="Quotes"
            value={drafted > 0 ? <span className="num">{drafted} drafted</span> : undefined}
          />
        ) : null}
        <Cell
          href="/app/crew"
          icon={icon(LayoutGrid)}
          label="Crew"
          value={
            crew.working > 0 ? (
              <span className="more-working">
                <span className="more-ok" aria-hidden="true" />
                {crew.working} working
              </span>
            ) : undefined
          }
        />
        <Cell href="/app/reports" icon={icon(ChartColumn)} label="Reports" value={`Week ${week}`} />
        <Cell href="/app/results" icon={icon(TrendingUp)} label="Results" />
        <Cell href="/app/inbox" icon={icon(Inbox)} label="Inbox" />
        <Cell href="/app/customers" icon={icon(Building2)} label="Customers" />
        {has('knowledge_officer') ? (
          <Cell href="/app/ask" icon={icon(MessageCircleQuestion)} label="Ask" />
        ) : null}
        {has('tender_analyst') ? <Cell href="/app/tenders" icon={icon(FileStack)} label="Tenders" /> : null}
        <Cell href="/app/settings" icon={icon(SlidersHorizontal)} label="Settings" />
      </nav>

      <div className="group">
        <Cell
          href="/app/settings/brief"
          icon={icon(MessageCircle)}
          label="Owner’s morning brief"
          value={rules.brief.enabled ? <span className="num">{rules.brief.time}</span> : 'Off'}
        />
        {support ? (
          <Cell href={`https://wa.me/${support.replace(/\D/g, '')}`} icon={icon(CircleHelp)} label="Help" />
        ) : null}
        <form action={signOutAction}>
          <button type="submit" className="cell more-out">
            {icon(LogOut)}
            <span>Sign out</span>
          </button>
        </form>
      </div>
    </div>
  );

  return <AppScreen active="more" shared={content} mobile={{ title: 'More', actions: false }} />;
}
