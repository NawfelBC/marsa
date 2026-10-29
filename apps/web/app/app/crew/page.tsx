import { CREW, type CrewRoleKey, type Package } from '@marsa/core/crew';
import { localDay, untilReal } from '@marsa/core/metrics';
import { crewOfJob } from '@marsa/jobs';
import { memoryRepo, metrics, tenantsRepo } from '@marsa/db';
import { Badge, Button, CrewIcon, StatusDot, cx } from '@marsa/ui';
import { ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import { clock } from '@/lib/server';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import { crewFigures } from './_lib/figures';
import {
  GROUPS,
  PACKAGE_LABEL,
  STATUS,
  assistLine,
  crewStatus,
  hiredLine,
  operatorLine,
  pitchSentence,
  roleFigures,
  roleLine,
  rolesOfGroup,
  talkToOperatorHref,
  unbilledHint,
  type CrewFigure,
  type CrewFigures,
  type CrewStatus,
} from './_lib/view';

export const metadata: Metadata = { title: 'Crew' };

// The crew (02 §2.10, design/screens/Crew and PhoneCrew): one table grouped by package, each crew member
// with what it did today and its track record; the members outside the package close the list with what
// they would bring. Every figure comes from the database.

interface Member {
  role: CrewRoleKey;
  status: CrewStatus;
  /** Rules waiting for confirmation: the row says so and links to "What it learned". */
  toConfirm: number;
}

const toConfirmText = (n: number, short = false) =>
  `${n} ${short ? '' : 'learned '}${n === 1 ? 'rule' : 'rules'} to confirm`;

function Figure({ figure }: { figure: CrewFigure }) {
  return (
    <div className="crew-fig">
      <b>{figure.value}</b>
      <span>{figure.label}</span>
    </div>
  );
}

function HiredRow({ member, figures }: { member: Member; figures: CrewFigures }) {
  const role = CREW[member.role];
  const status = STATUS[member.status];
  const { today, record } = roleFigures(member.role, figures);
  const href = `/app/crew/${member.role}`;
  return (
    <tr className="linked">
      <td>
        <div className="crew-who">
          <span className="ico">
            <CrewIcon role={member.role} size={15} />
          </span>
          <div>
            <a href={href} className="row-link">
              <b>{role.title}</b>
            </a>
            <span>
              {role.assists.charAt(0).toUpperCase() + role.assists.slice(1)}
              {member.toConfirm > 0 ? (
                <>
                  {' · '}
                  <a href={`${href}?tab=learned`} className="lnk row-act">
                    {toConfirmText(member.toConfirm)}
                  </a>
                </>
              ) : null}
            </span>
          </div>
        </div>
      </td>
      <td>
        <Figure figure={today} />
      </td>
      <td>
        <Figure figure={record} />
      </td>
      <td>
        <StatusDot tone={status.tone}>{status.label}</StatusDot>
      </td>
      <td className="crew-chev">
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
      </td>
    </tr>
  );
}

function NotHiredRow({ role, figures }: { role: CrewRoleKey; figures: CrewFigures }) {
  const hint = unbilledHint(role, figures);
  return (
    <tr className="off">
      <td>
        <div className="crew-who">
          <span className="ico dashed">
            <CrewIcon role={role} size={15} />
          </span>
          <div>
            <b>{CREW[role].title}</b>
            <span>{pitchSentence(role)}</span>
          </div>
        </div>
      </td>
      <td colSpan={2}>
        {hint ? (
          <span className="crew-hint">
            Already spotted <strong className="num">{hint}</strong> this week in your invoices
          </span>
        ) : null}
      </td>
      <td>
        <StatusDot tone="muted">{STATUS.not_hired.label}</StatusDot>
      </td>
      <td />
    </tr>
  );
}

export default async function CrewPage() {
  const { scope, tenant, rules, now } = await shellData();
  const tz = tenant.timezone;
  const [crewRows, attention, pendingRules, crewToday, figures] = await Promise.all([
    tenantsRepo.listCrew(scope),
    metrics.crewNeedingAttention(scope, now, crewOfJob),
    memoryRepo.proposals(scope),
    // The same "working today" as Home and the sidebar, so the screens agree.
    metrics.crewWorking(scope, untilReal(localDay(now, tz), clock.now())),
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

  const groups = GROUPS.map((g) => {
    const members = rolesOfGroup(g.package).map((role): Member => ({
      role,
      status: crewStatus(role, { package: pkg, row: rows.get(role), attention: attentionSet }),
      toConfirm: toConfirm.get(role) ?? 0,
    }));
    return {
      ...g,
      hired: members.filter((m) => m.status !== 'not_hired'),
      notHired: members.filter((m) => m.status === 'not_hired').map((m) => m.role),
    };
  });
  const hired = groups.flatMap((g) => g.hired).filter((m) => m.status !== 'paused');
  const anyNotHired = groups.some((g) => g.notHired.length > 0);
  const operator = operatorLine(rules.operator.name, rules.operator.qualityReviewDay);
  const talkHref = anyNotHired ? talkToOperatorHref(rules.operator.whatsappSupportNumber, tenant.name) : null;

  const desktop = (
    <>
      <header className="detail-head">
        <div className="stack" style={{ gap: 4 }}>
          <h1 className="h1 sm">Crew</h1>
          <span className="page-sub">{assistLine(hired.length)}</span>
        </div>
        <div className="cluster" style={{ gap: 14 }}>
          <div className="crew-pkg">
            <span>{PACKAGE_LABEL[pkg]}</span>
            <span className="meta">{operator}</span>
          </div>
          {talkHref ? (
            <Button href={talkHref} variant="secondary" target="_blank" rel="noopener noreferrer">
              Talk to your operator
            </Button>
          ) : null}
        </div>
      </header>
      <div className="tbl-wrap" tabIndex={0}>
        <table className="tbl crew-tbl">
          <caption className="sr-only">Crew members</caption>
          <thead>
            <tr>
              <th scope="col">Crew member</th>
              <th scope="col">Today</th>
              <th scope="col">Track record</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.package}>
              <tr className="crew-g">
                <th scope="rowgroup" colSpan={5}>
                  <span className="cluster" style={{ gap: 8 }}>
                    <span className="crew-g-title">{g.title}</span>
                    <Badge>{g.badge}</Badge>
                    {g.hired.length === 0 ? <span className="meta">Not in your package yet</span> : null}
                  </span>
                </th>
              </tr>
              {g.hired.map((m) => (
                <HiredRow key={m.role} member={m} figures={figures} />
              ))}
              {g.notHired.map((role) => (
                <NotHiredRow key={role} role={role} figures={figures} />
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );

  const phoneBody = (
    <>
      <h1 className="sr-only">Crew</h1>
      <p className="crew-count">
        <StatusDot tone={crewToday.working > 0 ? 'ok' : 'muted'}>
          {hiredLine(hired.length, crewToday.working)}
        </StatusDot>
      </p>
      {groups.map((g) => {
        const hint = g.notHired.map((r) => unbilledHint(r, figures)).find(Boolean);
        const others = (
          <>
            <span className="crew-others-names">{g.notHired.map((r) => CREW[r].title).join(', ')}</span>
            <span className="meta num">
              {hint
                ? `${CREW.cost_controller.title} already spotted ${hint} this week`
                : 'Not in your package yet'}
            </span>
          </>
        );
        return (
          <section key={g.package} className="stack" style={{ gap: 8 }} aria-label={g.title}>
            <div className="crew-gl">
              <h2>{g.title}</h2>
              <span>{g.badge}</span>
            </div>
            {g.hired.length > 0 ? (
              <ul className="group crew-list" aria-label={`${g.title} crew`}>
                {g.hired.map((m) => {
                  const status = STATUS[m.status];
                  return (
                    <li key={m.role}>
                      <a href={`/app/crew/${m.role}`} className="crew-row">
                        <span className="ico">
                          <CrewIcon role={m.role} size={15} />
                        </span>
                        <span className="row-main">
                          <b>{CREW[m.role].title}</b>
                          <small className="num">
                            {roleLine(m.role, figures)}
                            {m.toConfirm > 0 ? (
                              <>
                                {' · '}
                                <span className="crew-confirm">{toConfirmText(m.toConfirm, true)}</span>
                              </>
                            ) : null}
                          </small>
                        </span>
                        {/* The dot alone for the usual "Working"; anything else is said in words too. */}
                        {m.status === 'working' ? (
                          <StatusDot tone={status.tone} className="dot-only">
                            <span className="sr-only">{status.label}</span>
                          </StatusDot>
                        ) : (
                          <StatusDot tone={status.tone} className="crew-row-st">
                            {status.label}
                          </StatusDot>
                        )}
                      </a>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {g.notHired.length > 0 ? (
              talkHref ? (
                <a
                  href={talkHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cx('group', 'crew-others')}
                >
                  <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                    {others}
                    <span className="sr-only">Talk to your operator</span>
                  </span>
                  <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" className="chev" />
                </a>
              ) : (
                <div className={cx('group', 'crew-others')}>
                  <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                    {others}
                  </span>
                </div>
              )
            ) : null}
          </section>
        );
      })}
    </>
  );

  return (
    <AppScreen
      active="crew"
      mainClassName="crew"
      desktop={desktop}
      mobile={{
        title: 'Crew',
        subtitle: PACKAGE_LABEL[pkg],
        // Crew opens from More on a phone: back to it, no tab bar (as Quotes and Customers).
        back: { href: '/app/more', label: 'More' },
        body: phoneBody,
      }}
    />
  );
}
