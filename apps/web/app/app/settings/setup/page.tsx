import { CREW_PROMPTS } from '@marsa/core/crew-modes';
import { isRoleInPackage, type Package } from '@marsa/core/crew';
import { weekdaysLabel } from '@marsa/core/metrics';
import { importProgress } from '@marsa/core/rate-memory';
import { pricingRepo, rateMemoryRepo, tenantsRepo, usersRepo } from '@marsa/db';
import { Avatar, Button } from '@marsa/ui';
import { Check } from 'lucide-react';
import type { Metadata } from 'next';
import { businessNow, clock } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { shellData } from '../../_shell/data';
import { SettingsFrame } from '../_components/frame';
import { setupSteps } from './_lib/steps';

export const metadata: Metadata = { title: 'Onboarding' };

const GOLDEN_WINDOW = 30 * 86_400_000;
// A pilot on email forwarding (B102) has its mail in once the operator has set up its alias.
const MAIL_KINDS: readonly string[] = ['outlook', 'gmail', 'demo_email', 'forwarding'];

export default async function SetupPage() {
  // Its own path first, so a signed-out visit returns here after signing in.
  await requireAppUser('/app/settings/setup');
  const { scope, rules } = await shellData();
  const now = await businessNow(scope);
  const [tenant, connections, sheets, margins, team, crew, imports] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.listConnections(scope),
    pricingRepo.listRateSheets(scope),
    pricingRepo.listMarginRules(scope),
    usersRepo.listUsers(scope),
    tenantsRepo.listCrew(scope),
    rateMemoryRepo.listImports(scope, 20),
  ]);
  // Imported once every email of it is read for prices, not when its emails are merely stored.
  const wall = clock.now();
  const imported = imports.find((i) => importProgress(i, wall).state === 'done');
  const pkg = tenant.package as Package;
  const hired = crew.filter((c) => c.enabled && isRoleInPackage(c.roleKey, pkg));
  const since = new Date(now.getTime() - GOLDEN_WINDOW);
  const passed = tenant.isDemo
    ? 0
    : (
        await Promise.all(
          hired.map((c) => tenantsRepo.goldenTestPassed(scope, { suites: CREW_PROMPTS[c.roleKey], since })),
        )
      ).filter(Boolean).length;
  const active = team.filter((u) => u.isActive);
  const steps = setupSteps({
    mailboxesConnected: connections.filter((c) => c.status === 'connected' && MAIL_KINDS.includes(c.kind))
      .length,
    activeRateSheets: sheets.filter((s) => s.status === 'active').length,
    pricesQuotes: hired.some((c) => c.roleKey === 'pricing_officer'),
    marginRules: margins.length,
    hiredCrew: hired.length,
    goldenPassed: passed,
    isDemo: tenant.isDemo,
    activeUsers: active.length,
    signedInUsers: active.filter((u) => u.lastLoginAt !== null).length,
    crewActive: hired.filter((c) => c.mode === 'normal').length,
    pastEmails: {
      imported: imported !== undefined,
      rates: imported?.ratesObserved ?? 0,
      days: rules.pricing.rateMemory.backfillDays,
    },
  });
  const next = steps.find((s) => !s.done);
  const done = steps.filter((s) => s.done).length;
  const percent = Math.round((done / steps.length) * 100);
  const operator = rules.operator.name;
  const support = rules.operator.whatsappSupportNumber;
  const initials = (operator ?? 'Marsa')
    .split(/\s+/)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2);
  return (
    <SettingsFrame section="setup">
      <div className="ob">
        <div className="ob-main">
          <section className="ob-head" aria-labelledby="ob-h">
            <div className="ob-head-text">
              <h2 id="ob-h">Getting started</h2>
              <span>
                {done} of {steps.length} steps done.{' '}
                {next
                  ? `Next: ${next.title.charAt(0).toLowerCase()}${next.title.slice(1)}.`
                  : 'Your crew is live.'}
              </span>
            </div>
            <span className="num meta">{percent}%</span>
            <div
              className="ob-bar"
              role="progressbar"
              aria-label="Onboarding"
              aria-valuemin={0}
              aria-valuemax={steps.length}
              aria-valuenow={done}
              aria-valuetext={`${done} of ${steps.length} steps done`}
            >
              <i style={{ width: `${percent}%` }} />
            </div>
          </section>
          <ol className="panel ob-steps" aria-label="Onboarding steps">
            {steps.map((s, i) => {
              const state = s.done ? 'done' : s === next ? 'now' : 'todo';
              return (
                <li key={s.id} className={state === 'now' ? 'step now' : 'step'}>
                  <span className={`mk ${state} num`} aria-hidden="true">
                    {s.done ? <Check size={12} strokeWidth={3} /> : i + 1}
                  </span>
                  <div className="step-main">
                    <b>
                      {s.title}
                      <span className="sr-only">
                        {state === 'done' ? ', done' : state === 'now' ? ', next' : ', to do'}
                      </span>
                    </b>
                    <p>{s.detail}</p>
                  </div>
                  <Button
                    href={s.action.href}
                    size="sm"
                    variant={state === 'done' ? 'ghost' : state === 'now' ? 'primary' : 'secondary'}
                  >
                    {s.action.label}
                  </Button>
                </li>
              );
            })}
          </ol>
        </div>
        <aside className="ob-aside" aria-label="Help with onboarding">
          <section className="panel ob-operator">
            <div className="ob-operator-who">
              <Avatar initials={initials} />
              <div>
                <span className="ob-operator-name">{operator ?? 'Your operator'}</span>
                <span className="meta">Your Marsa operator</span>
              </div>
            </div>
            <p>
              Helps with every step and reviews your crew’s quality on{' '}
              {weekdaysLabel(rules.operator.qualityReviewDay)}.
            </p>
            {support ? (
              <Button href={`https://wa.me/${support.replace(/\D/g, '')}`} size="sm">
                Message {operator?.split(' ')[0] ?? 'your operator'}
              </Button>
            ) : null}
          </section>
          <section className="ob-data">
            <h3>Your data</h3>
            <p>Every action is logged.</p>
          </section>
        </aside>
      </div>
    </SettingsFrame>
  );
}
