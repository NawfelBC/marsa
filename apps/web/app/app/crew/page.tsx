import { CREW, type CrewRoleKey, type Package } from '@marsa/core/crew';
import { localDay, periodSoFar, shortMonthName, weekdaysLabel } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { crewOfJob } from '@marsa/jobs';
import {
  briefsRepo,
  conciergeRepo,
  crewStatsRepo,
  memoryRepo,
  metrics,
  salesRepo,
  tenantsRepo,
} from '@marsa/db';
import {
  Button,
  Card,
  Chip,
  CrewIcon,
  cx,
  GroupedList,
  Cell,
  IconTile,
  MobileCard,
  MobileList,
  MobileListItem,
  MobileSection,
  PageHead,
} from '@marsa/ui';
import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import {
  GROUPS,
  PACKAGE_LABEL,
  STATUS_CHIP,
  assistLine,
  crewStatus,
  operatorLine,
  pitchSentence,
  roleLine,
  roleStats,
  rolesOfGroup,
  talkToOperatorHref,
  teaser,
  type CrewFigures,
  type CrewStatus,
} from './_lib/view';

export const metadata: Metadata = { title: 'Your crew' };

const DAY = 86_400_000;

/** Every figure the cards show (02 §2.10), each in its own window (D11: "Today" counts from 00:00). */
async function crewFigures(
  scope: Awaited<ReturnType<typeof shellData>>['scope'],
  input: {
    now: Date;
    timeZone: string;
    currency: string;
    brief: { enabled: boolean; time: string; weeklyReportDay: string };
  },
): Promise<CrewFigures> {
  const { now, timeZone } = input;
  const today = localDay(now, timeZone);
  const month = periodSoFar('month', now, timeZone, '00:00');
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const [
    linking,
    checked,
    chasesToday,
    documentsRecovered,
    invoices,
    briefs,
    quotesToday,
    pricing,
    partners,
    followupsToday,
    wonAfterFollowup,
    chats,
    money,
    collections,
    tenders,
    knowledge,
    unbilledHintMinor,
  ] = await Promise.all([
    crewStatsRepo.linking(scope, { today: today.start, weekAgo }),
    metrics.checkedStats(scope, today),
    crewStatsRepo.actionCount(scope, 'chase.drafted', today.start),
    crewStatsRepo.documentsRecovered(scope, weekAgo),
    metrics.invoiceStats(scope, month),
    briefsRepo.recentBriefs(scope, 10),
    crewStatsRepo.actionCount(scope, 'quote.drafted', today.start),
    metrics.approvedWithoutEdits(scope, month, 'pricing_officer'),
    crewStatsRepo.partnerRequests(scope, new Date(now.getTime() - 30 * DAY)),
    salesRepo.followupsDrafted(scope, today.start),
    crewStatsRepo.wonAfterFollowup(scope, month.start),
    conciergeRepo.chatsSince(scope, today.start),
    crewStatsRepo.moneyFound(scope, month.start),
    crewStatsRepo.collections(scope, month.start),
    crewStatsRepo.tenderWork(scope, month.start),
    crewStatsRepo.knowledgeWork(scope, weekAgo),
    crewStatsRepo.unbilledHints(scope, weekAgo),
  ]);
  const todayDate = localDateString(now, timeZone);
  const sentToday = briefs.find((b) => b.forDate === todayDate && b.sentAt)?.sentAt ?? null;
  return {
    currency: input.currency,
    timeZone,
    monthShort: shortMonthName(now, timeZone),
    linking,
    checked,
    chasesToday,
    documentsRecovered,
    apFlaggedMonthMinor: invoices.moneyFlaggedMinor,
    brief: { ...input.brief, sentAt: sentToday },
    quotesToday,
    pricingUneditedPercent: pricing.percent,
    partners,
    followupsToday,
    wonAfterFollowup,
    chats,
    money,
    collections,
    tenders,
    knowledge,
    unbilledHintMinor,
  };
}

const row: CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13 };
const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
  gap: 14,
};

interface CardModel {
  role: CrewRoleKey;
  status: CrewStatus;
  /** Rules waiting for confirmation: the card stands out and leads to "What it learned". */
  toConfirm: number;
}

function HiredCard({ card, figures, glow }: { card: CardModel; figures: CrewFigures; glow: boolean }) {
  const role = CREW[card.role];
  const chip = STATUS_CHIP[card.status];
  const stats = roleStats(card.role, figures);
  return (
    <a
      className={cx('m-card m-pad', glow && 'm-glow')}
      href={`/app/crew/${card.role}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        color: 'var(--text)',
        textDecoration: 'none',
      }}
    >
      <div className="m-head">
        <IconTile tone="accent" size="lg">
          <CrewIcon role={card.role} size={22} />
        </IconTile>
        <Chip tone={chip.tone} dot>
          {chip.label}
        </Chip>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span className="m-h3">{role.title}</span>
        <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{role.assists}</span>
      </div>
      {stats.map((s) => (
        <div key={s.label} style={row}>
          <span style={{ color: 'var(--muted)' }}>{s.label}</span>
          <span className={s.numeric ? 'm-num' : undefined} style={{ fontWeight: 700, textAlign: 'right' }}>
            {s.value}
          </span>
        </div>
      ))}
      {card.toConfirm > 0 ? (
        <span style={{ fontSize: 12.5, color: 'var(--accent-text)', fontWeight: 700 }}>
          {card.toConfirm === 1 ? '1 learned rule to confirm' : `${card.toConfirm} learned rules to confirm`}
        </span>
      ) : null}
    </a>
  );
}

function NotHiredCard({ role, figures }: { role: CrewRoleKey; figures: CrewFigures }) {
  const info = CREW[role];
  const hint = teaser(role, figures);
  return (
    <Card
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        borderStyle: 'dashed',
        background: 'transparent',
        boxShadow: 'none',
      }}
    >
      <div className="m-head">
        <IconTile size="lg">
          <CrewIcon role={role} size={22} />
        </IconTile>
        <Chip tone="muted">Not hired</Chip>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span className="m-h3">{info.title}</span>
        <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{info.pitch}</span>
      </div>
      {hint ? <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>{hint}</span> : null}
    </Card>
  );
}

export default async function CrewPage() {
  const { scope, tenant, rules, now } = await shellData();
  const tz = tenant.timezone;
  const [crewRows, attention, pendingRules, figures] = await Promise.all([
    tenantsRepo.listCrew(scope),
    metrics.crewNeedingAttention(scope, now, crewOfJob),
    memoryRepo.proposals(scope),
    crewFigures(scope, {
      now,
      timeZone: tz,
      currency: tenant.currency,
      brief: {
        enabled: rules.brief.enabled,
        time: rules.brief.time,
        weeklyReportDay: rules.brief.weeklyReportDay,
      },
    }),
  ]);
  const pkg = tenant.package as Package;
  const rows = new Map(crewRows.map((r) => [r.roleKey, r]));
  const attentionSet = new Set(attention);
  const toConfirm = new Map<string, number>();
  for (const p of pendingRules) toConfirm.set(p.crewRoleKey, (toConfirm.get(p.crewRoleKey) ?? 0) + 1);

  const groups = GROUPS.map((g) => ({
    ...g,
    cards: rolesOfGroup(g.package).map((role): CardModel => ({
      role,
      status: crewStatus(role, { package: pkg, row: rows.get(role), attention: attentionSet }),
      toConfirm: toConfirm.get(role) ?? 0,
    })),
  }));
  const hired = groups
    .flatMap((g) => g.cards)
    .filter((c) => c.status !== 'not_hired' && c.status !== 'paused');
  // The kit allows one glow per screen: the first crew member with rules to confirm.
  const glowRole = hired.find((c) => c.toConfirm > 0)?.role ?? null;
  const anyNotHired = groups.some((g) => g.cards.some((c) => c.status === 'not_hired'));
  const operator = operatorLine(rules.operator.name);
  const review = `Weekly quality review on ${weekdaysLabel(rules.operator.qualityReviewDay)}`;
  const talkHref = anyNotHired ? talkToOperatorHref(rules.operator.whatsappSupportNumber, tenant.name) : null;
  const talkButton = (block: boolean) =>
    talkHref ? (
      <Button
        href={talkHref}
        variant="secondary"
        size={block ? 'lg' : undefined}
        block={block}
        target="_blank"
        rel="noopener noreferrer"
      >
        Talk to your operator
      </Button>
    ) : null;

  const desktop = (
    <>
      <PageHead
        eyebrow={`${PACKAGE_LABEL[pkg]} · supervised by your Marsa operator`}
        title="Your Marsa crew"
        sub={assistLine(hired.length)}
        actions={
          <Card
            padded={false}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '10px 16px 10px 10px',
              borderRadius: 999,
            }}
          >
            <span className="m-avatar" aria-hidden="true" style={{ width: 36, height: 36 }}>
              {operator.initials}
            </span>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>{operator.line}</span>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{review}</span>
            </div>
          </Card>
        }
      />
      {groups.map((g) => (
        <section
          key={g.package}
          aria-labelledby={`crew-${g.package}`}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div className="m-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h2 className="m-h2" id={`crew-${g.package}`}>
                {g.title}
              </h2>
              <Chip tone="muted">{g.chip}</Chip>
            </div>
            {g.package === 'full' ? talkButton(false) : null}
          </div>
          <div style={grid}>
            {g.cards.map((card) =>
              card.status === 'not_hired' ? (
                <NotHiredCard key={card.role} role={card.role} figures={figures} />
              ) : (
                <HiredCard key={card.role} card={card} figures={figures} glow={card.role === glowRole} />
              ),
            )}
          </div>
        </section>
      ))}
    </>
  );

  const mobileBody = (
    <>
      <MobileCard
        glow
        aria-label="Crew summary"
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
      >
        <h1 className="m-sr">Your Marsa crew</h1>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <span
            className="m-num"
            style={{ fontSize: 44, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1 }}
          >
            {hired.length}
          </span>
          <span style={{ fontSize: 14, color: 'var(--text-2)' }}>
            {hired.length === 1 ? 'crew member working today' : 'crew members working today'}
          </span>
        </div>
        <p className="mm-sub" style={{ fontSize: 13, color: 'var(--text-2)' }}>
          Each one learns from every correction your staff make.
        </p>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            paddingTop: 12,
            borderTop: '1px solid var(--line)',
          }}
        >
          <span className="mm-avatar" aria-hidden="true">
            {operator.initials}
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
            <span style={{ fontSize: 13.5, fontWeight: 700 }}>{operator.line}</span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{review}</span>
          </div>
        </div>
      </MobileCard>
      {groups.map((g) => {
        const hiredCards = g.cards.filter((c) => c.status !== 'not_hired');
        const notHired = g.cards.filter((c) => c.status === 'not_hired');
        return (
          <MobileSection key={g.package} title={g.title} aside={<Chip tone="muted">{g.chip}</Chip>}>
            {hiredCards.length > 0 ? (
              <MobileList label={`${g.title} crew`}>
                {hiredCards.map((card) => {
                  const chip = STATUS_CHIP[card.status];
                  return (
                    <MobileListItem
                      key={card.role}
                      href={`/app/crew/${card.role}`}
                      selected={card.role === glowRole}
                      chevron={card.role === glowRole}
                      tile={
                        <IconTile tone="accent">
                          <CrewIcon role={card.role} />
                        </IconTile>
                      }
                      title={CREW[card.role].title}
                      badge={
                        <Chip tone={chip.tone} dot>
                          {chip.label}
                        </Chip>
                      }
                      desc={roleLine(card.role, figures)}
                    />
                  );
                })}
              </MobileList>
            ) : null}
            {notHired.length > 0 ? (
              <GroupedList dashed label={`${g.title}: not hired`}>
                {notHired.map((card) => (
                  <Cell
                    key={card.role}
                    icon={
                      <span
                        className="m-tile"
                        aria-hidden="true"
                        style={{ width: 34, height: 34, borderRadius: 10 }}
                      >
                        <CrewIcon role={card.role} size={16} />
                      </span>
                    }
                    title={CREW[card.role].title}
                    desc={teaser(card.role, figures, true) ?? pitchSentence(card.role)}
                    value={<Chip tone="muted">Not hired</Chip>}
                  />
                ))}
              </GroupedList>
            ) : null}
            {g.package === 'full' ? talkButton(true) : null}
          </MobileSection>
        );
      })}
    </>
  );

  return (
    <AppScreen
      active="crew"
      desktop={desktop}
      mobile={{ title: 'Your Marsa crew', subtitle: PACKAGE_LABEL[pkg], tabBar: true, body: mobileBody }}
    />
  );
}
