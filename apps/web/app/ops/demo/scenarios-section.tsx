import { samePhone } from '@marsa/core/inbound';
import { briefsRepo, demoAdminRepo, usersRepo, type OperatorDb, type TenantDb } from '@marsa/db';
import { DEMO_SCENARIOS } from '@marsa/fixtures';
import { Button, Card, CardHeader, Chip, Stack } from '@marsa/ui/legacy';
import type { Tone } from '@marsa/ui/legacy';
import { AutoRefresh } from '../../_components/auto-refresh';
import { elapsedLabel, latestRun, scenarioView, type ScenarioStatus } from './_lib/scenarios';
import { RunScenario } from './scenario-forms';

// "Inject scenario" (09 §3.3): one row per scenario with its status, elapsed time and trace.

const STATUS: Record<ScenarioStatus, { label: string; tone: Tone }> = {
  idle: { label: 'Idle', tone: 'muted' },
  running: { label: 'Running', tone: 'info' },
  waiting: { label: 'Your turn', tone: 'accent' },
  done: { label: 'Done', tone: 'ok' },
  failed: { label: 'Failed', tone: 'crit' },
  not_recorded: { label: 'Not recorded', tone: 'crit' },
};

export async function ScenariosSection({
  op,
  scope,
  tenantId,
  full,
  now,
  realNow,
}: {
  op: OperatorDb;
  scope: TenantDb;
  tenantId: string;
  full: boolean;
  /** The demo's business time (the owner's 10-minute YES window runs on it). */
  now: Date;
  /** Real time: runs are stamped with it, so elapsed times use it too. */
  realNow: Date;
}) {
  const steps = await demoAdminRepo.scenarioRuns(op, tenantId);
  const runs = new Map(DEMO_SCENARIOS.map((d) => [d.key, latestRun(steps, d.key)]));
  const live = [...runs.values()].flat();
  const progress = await demoAdminRepo.scenarioProgress(op, tenantId, {
    traceIds: live.map((s) => s.traceId),
    messageIds: live.flatMap((s) => (s.messageId ? [s.messageId] : [])),
  });
  // Marsa waiting for the owner's YES (D6) unlocks scenario 5's second step.
  const team = await usersRepo.listUsers(scope);
  const askedFor = async (phone: string) => {
    const user = team.find((u) => u.isActive && samePhone(u.whatsappPhone, phone));
    return user ? (await briefsRepo.pendingConfirmation(scope, user.id, now)) !== null : false;
  };
  const rows = await Promise.all(
    DEMO_SCENARIOS.map(async (def) => {
      const run = runs.get(def.key) ?? [];
      const asked = def.followUp?.readyWhen === 'confirmation_asked' && def.whatsapp && run.length > 0;
      return {
        def,
        view: scenarioView(def, run, progress, realNow, asked ? await askedFor(def.whatsapp!.from) : false),
      };
    }),
  );
  const active = rows.some((r) => r.view.status === 'running');
  return (
    <Card as="section" aria-label="Scenarios">
      <Stack gap={12}>
        <CardHeader
          title="Scenarios"
          titleAs="h2"
          subtitle="Each one enters through the real door (the demo mailbox or the WhatsApp simulator) and the crew does the rest."
        />
        {active ? <AutoRefresh seconds={3} /> : null}
        <ol className="m-stack" style={{ gap: 0, margin: 0, padding: 0, listStyle: 'none' }}>
          {rows.map(({ def, view }) => {
            const locked = def.full && !full;
            const status = STATUS[view.status];
            return (
              <li key={def.key} className="m-row" data-scenario={def.key}>
                <div className="m-row-main">
                  <span className="m-meta">
                    {def.number} · {def.email ? 'Email' : def.whatsapp ? 'WhatsApp' : 'Screen'}
                    {def.full ? ' · Full' : ''}
                  </span>
                  <span className="m-title">{def.title}</span>
                  <span className="m-desc">{locked ? 'Needs the Full package.' : def.sees}</span>
                  {view.detail && view.status !== 'done' ? (
                    <span
                      className="m-desc"
                      role={view.status === 'failed' || view.status === 'not_recorded' ? 'alert' : undefined}
                    >
                      {view.detail}
                    </span>
                  ) : null}
                </div>
                <div className="m-row-actions m-cluster" style={{ gap: 8 }}>
                  {def.open ? (
                    <Button href={def.open} size="sm" target="_blank" rel="noreferrer">
                      Open
                    </Button>
                  ) : (
                    <>
                      <Chip tone={status.tone} dot>
                        {status.label}
                        {view.elapsedMs !== null ? ` · ${elapsedLabel(view.elapsedMs)}` : ''}
                      </Chip>
                      {view.traceId ? (
                        <Button href={`/ops/traces/${view.traceId}`} size="sm" variant="ghost">
                          Show trace
                        </Button>
                      ) : null}
                      {view.followUpReady && def.followUp ? (
                        <RunScenario
                          tenantId={tenantId}
                          scenarioKey={def.key}
                          label={def.followUp.label}
                          step={2}
                          runId={view.runId}
                          variant="primary"
                        />
                      ) : null}
                      <RunScenario
                        tenantId={tenantId}
                        scenarioKey={def.key}
                        label={view.status === 'idle' ? 'Run' : 'Run again'}
                        disabled={locked}
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </Stack>
    </Card>
  );
}
