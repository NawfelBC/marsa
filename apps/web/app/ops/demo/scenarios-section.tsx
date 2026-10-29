import { samePhone } from '@marsa/core/inbound';
import { briefsRepo, demoAdminRepo, usersRepo, type OperatorDb, type TenantDb } from '@marsa/db';
import { DEMO_SCENARIOS } from '@marsa/fixtures';
import { Badge, Button, Panel, Section, StatusDot, type Tone } from '@marsa/ui';
import { AutoRefresh } from '../../_components/auto-refresh';
import { shortTrace } from '../_lib/format';
import { elapsedLabel, latestRun, scenarioView, type ScenarioStatus } from './_lib/scenarios';
import { RunScenario } from './scenario-forms';

// "Scenarios" (09 §3.3, design/screens/OpsDemo): one row per scenario with the door it comes in through,
// its status, elapsed time and trace, and Run (or its second step once that is ready).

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
  const door = (def: (typeof DEMO_SCENARIOS)[number]) => {
    if (def.email) return `Email to ${def.email.mailbox}@`;
    if (def.whatsapp) {
      const person = team.find((u) => samePhone(u.whatsappPhone, def.whatsapp!.from));
      return `WhatsApp · ${person?.name ?? 'customer'}`;
    }
    return 'A page, pre-filled';
  };
  return (
    <Section
      title="Scenarios"
      action={<span className="meta">Injected through the same inbox and webhook as real data</span>}
    >
      {active ? <AutoRefresh seconds={3} /> : null}
      <Panel>
        <div className="tbl-wrap" tabIndex={0}>
          <table className="tbl">
            <caption className="sr-only">Scenarios</caption>
            <thead>
              <tr>
                <th scope="col" className="r">
                  #
                </th>
                <th scope="col">Scenario</th>
                <th scope="col">Comes in through</th>
                <th scope="col">Status</th>
                <th scope="col" className="r">
                  Elapsed
                </th>
                <th scope="col">Trace</th>
                <th scope="col" className="r">
                  Run
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ def, view }) => {
                const locked = def.full && !full;
                const status = locked
                  ? { label: 'Needs Full package', tone: 'muted' as const }
                  : STATUS[view.status];
                const problem = view.status === 'failed' || view.status === 'not_recorded';
                return (
                  <tr key={def.key} data-scenario={def.key}>
                    <td className="r num c-muted">{def.number}</td>
                    <td className="strong">
                      <span className="ops-two-line">
                        {/* What the audience sees (09 §3.3), on hover: the rows stay one line as designed. */}
                        <span className="ops-name" title={def.sees}>
                          {def.title.replace(/\s*\(Full\)$/, '')}
                          {def.full ? <Badge tone="muted">Full</Badge> : null}
                        </span>
                        {view.detail && view.status !== 'done' ? (
                          <span
                            className={problem ? 'ops-cell-err' : 'meta'}
                            role={problem ? 'alert' : undefined}
                          >
                            {view.detail}
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td>{door(def)}</td>
                    <td>{def.open ? '—' : <StatusDot tone={status.tone}>{status.label}</StatusDot>}</td>
                    <td className="r num">{view.elapsedMs !== null ? elapsedLabel(view.elapsedMs) : '–'}</td>
                    <td className="mono">
                      {view.traceId ? (
                        <a href={`/ops/traces/${view.traceId}`} className="lnk">
                          {shortTrace(view.traceId)}
                        </a>
                      ) : (
                        '–'
                      )}
                    </td>
                    <td className="r">
                      <div className="ops-btns ops-end">
                        {def.open ? (
                          <Button
                            href={def.open}
                            size="sm"
                            variant="secondary"
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open
                          </Button>
                        ) : (
                          <>
                            {view.followUpReady && def.followUp ? (
                              <RunScenario
                                tenantId={tenantId}
                                scenarioKey={def.key}
                                label={def.followUp.label}
                                name={def.title}
                                step={2}
                                runId={view.runId}
                                variant="primary"
                              />
                            ) : null}
                            <RunScenario
                              tenantId={tenantId}
                              scenarioKey={def.key}
                              label={view.status === 'idle' ? 'Run' : 'Run again'}
                              name={def.title}
                              disabled={locked}
                            />
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <span className="meta">
        In offline mode an unrecorded AI call fails loudly and the scenario shows &ldquo;Not recorded&rdquo;.
      </span>
    </Section>
  );
}
