import { CREW_PROMPTS } from '@marsa/core/crew-modes';
import { isRoleInPackage, type Package } from '@marsa/core/crew';
import { pricingRepo, tenantsRepo, usersRepo } from '@marsa/db';
import { Button, Card, CardHeader, Chip, Timeline } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { setupSteps } from './_lib/steps';

export const metadata: Metadata = { title: 'Setup' };

const GOLDEN_WINDOW = 30 * 86_400_000;
// A pilot on email forwarding (B102) has its mail in once the operator has set up its alias.
const MAIL_KINDS: readonly string[] = ['outlook', 'gmail', 'demo_email', 'forwarding'];

export default async function SetupPage() {
  const { scope } = await requireAppUser('/app/settings/setup');
  const now = await businessNow(scope);
  const [tenant, connections, sheets, margins, team, crew] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.listConnections(scope),
    pricingRepo.listRateSheets(scope),
    pricingRepo.listMarginRules(scope),
    usersRepo.listUsers(scope),
    tenantsRepo.listCrew(scope),
  ]);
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
  });
  const next = steps.find((s) => !s.done);
  const done = steps.filter((s) => s.done).length;
  return (
    <SettingsFrame
      section="setup"
      title="Setup"
      sub="The steps to go live with your crew. Your operator works through them with you."
    >
      <Card as="section" aria-label="Onboarding checklist">
        <CardHeader
          title="Onboarding checklist"
          subtitle={`${done} of ${steps.length} done`}
          action={
            done === steps.length ? (
              <Chip tone="ok" dot>
                Live
              </Chip>
            ) : undefined
          }
        />
        <Timeline
          label="Onboarding steps"
          items={steps.map((s) => ({
            id: s.id,
            state: s.done ? 'done' : s === next ? 'now' : 'todo',
            title: (
              <span className="m-cluster" style={{ gap: 10, justifyContent: 'space-between', width: '100%' }}>
                <span>{s.title}</span>
                <Chip tone={s.done ? 'ok' : s === next ? 'accent' : 'muted'}>
                  {s.done ? 'Done' : s === next ? 'Next' : 'To do'}
                </Chip>
              </span>
            ),
            meta: (
              <span className="m-cluster" style={{ gap: 10, justifyContent: 'space-between', width: '100%' }}>
                <span>{s.detail}</span>
                {s.done ? null : (
                  <Button href={s.action.href} variant={s === next ? 'primary' : 'secondary'} size="sm">
                    {s.action.label}
                  </Button>
                )}
              </span>
            ),
          }))}
        />
      </Card>
    </SettingsFrame>
  );
}
