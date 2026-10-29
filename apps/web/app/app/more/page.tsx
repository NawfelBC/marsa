import { isRoleInPackage } from '@marsa/core/crew';
import { calendarWeek, localDay, untilReal } from '@marsa/core/metrics';
import { isoWeek, localDateString } from '@marsa/core/time';
import { metrics } from '@marsa/db';
import { Card, Cell, Chip, GroupedList, IconTile, MobileCard, PageHead, Stack } from '@marsa/ui/legacy';
import {
  Building2,
  ChartColumn,
  CircleHelp,
  FileSpreadsheet,
  LogOut,
  MessageCircle,
  MessageCircleQuestion,
  SlidersHorizontal,
  Tag,
  Users,
  Inbox,
} from 'lucide-react';
import type { Metadata } from 'next';
import { clock } from '@/lib/server';
import { signOutAction } from '../../login/actions';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';

export const metadata: Metadata = { title: 'More' };

const icon = (Glyph: typeof Tag, tone: 'accent' | 'muted' = 'accent') => (
  <IconTile tone={tone}>
    <Glyph size={18} strokeWidth={1.8} aria-hidden="true" />
  </IconTile>
);

/** The phone's More tab (02 §2.3): profile, workspace links, the brief, help and sign out. */
export default async function MorePage() {
  const { user, scope, tenant, rules, now } = await shellData();
  const thisWeek = calendarWeek(now, tenant.timezone);
  const lastWeek = { start: new Date(thisWeek.start.getTime() - 7 * 86_400_000), end: thisWeek.start };
  const [crew, lastWeekTasks] = await Promise.all([
    metrics.crewWorking(scope, untilReal(localDay(now, tenant.timezone), clock.now())),
    metrics.tasksHandled(scope, lastWeek),
  ]);
  const week = isoWeek(localDateString(lastWeek.start, tenant.timezone)).week;
  const support = rules.operator.whatsappSupportNumber;
  const groups = (
    <>
      <MobileCard glow style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <span className="m-avatar" style={{ width: 56, height: 56, fontSize: 18 }} aria-hidden="true">
          {user.initials}
        </span>
        <Stack gap={2}>
          <strong style={{ fontSize: 18 }}>{user.name}</strong>
          {user.title ? <span className="m-desc">{user.title}</span> : null}
          <span className="m-desc">{tenant.name}</span>
        </Stack>
      </MobileCard>
      <section aria-label="Workspace">
        <h2
          className="m-eyebrow"
          style={{ margin: '0 0 10px', textTransform: 'uppercase', letterSpacing: '0.08em' }}
        >
          Workspace
        </h2>
        <GroupedList>
          {isRoleInPackage('pricing_officer', tenant.package) ? (
            <Cell href="/app/quotes" icon={icon(Tag)} title="Quotes" desc="Drafts, sent and won" />
          ) : null}
          {isRoleInPackage('knowledge_officer', tenant.package) ? (
            <Cell
              href="/app/ask"
              icon={icon(MessageCircleQuestion)}
              title="Ask"
              desc="Answers from your procedures"
            />
          ) : null}
          {isRoleInPackage('tender_analyst', tenant.package) ? (
            <Cell
              href="/app/tenders"
              icon={icon(FileSpreadsheet)}
              title="Tenders"
              desc="Customer tenders, priced"
            />
          ) : null}
          <Cell
            href="/app/customers"
            icon={icon(Building2)}
            title="Customers"
            desc="Shipments, quotes and balances"
          />
          <Cell
            href="/app/crew"
            icon={icon(Users)}
            title="Your crew"
            desc="What each crew member is doing"
            value={
              crew.hired > 0 ? (
                <Chip tone="ok" dot>
                  {crew.working} working
                </Chip>
              ) : undefined
            }
          />
          <Cell
            href="/app/reports"
            icon={icon(ChartColumn)}
            title="Weekly results"
            desc={`Week ${week} · ${lastWeekTasks.toLocaleString('en-US')} tasks`}
          />
          <Cell
            href="/app/inbox"
            icon={icon(Inbox)}
            title="Inbox"
            desc="Every email and message the crew read"
          />
          <Cell
            href="/app/settings"
            icon={icon(SlidersHorizontal)}
            title="Rules and settings"
            desc="Margins, approvals, connections"
          />
        </GroupedList>
      </section>
      <section aria-label="Other">
        <h2
          className="m-eyebrow"
          style={{ margin: '0 0 10px', textTransform: 'uppercase', letterSpacing: '0.08em' }}
        >
          Other
        </h2>
        <GroupedList>
          <Cell
            href="/app/settings/brief"
            icon={icon(MessageCircle, 'muted')}
            title="Owner’s WhatsApp brief"
            desc={rules.brief.enabled ? `Sent every day at ${rules.brief.time}` : 'Switched off'}
          />
          {support ? (
            <Cell
              href={`https://wa.me/${support.replace(/\D/g, '')}`}
              icon={icon(CircleHelp, 'muted')}
              title="Help and contact Marsa"
              desc="Your operator replies on WhatsApp"
            />
          ) : null}
          <form action={signOutAction} style={{ display: 'contents' }}>
            <button
              type="submit"
              className="mm-cell"
              style={{
                width: '100%',
                textAlign: 'left',
                background: 'none',
                border: 0,
                color: 'inherit',
                font: 'inherit',
                cursor: 'pointer',
              }}
            >
              {icon(LogOut, 'muted')}
              <span className="mm-cell-main">
                <span className="mm-cell-title">Sign out</span>
              </span>
            </button>
          </form>
        </GroupedList>
      </section>
      <p className="m-desc" style={{ textAlign: 'center' }}>
        Marsa · data stored in the UAE
      </p>
    </>
  );
  return (
    <AppScreen
      active="more"
      desktop={
        <>
          <PageHead title="More" />
          <Card style={{ maxWidth: 560 }}>
            <Stack gap={22}>{groups}</Stack>
          </Card>
        </>
      }
      mobile={{ title: 'More', subtitle: tenant.name, body: groups }}
    />
  );
}
