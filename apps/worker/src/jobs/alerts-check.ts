import type { Clock } from '@marsa/core/clock';
import type { OpsThresholds } from '@marsa/core/ops/alerts';
import { evaluateAlerts, planAlerts, refireMinutesFor, type AlertCondition } from '@marsa/core/ops/evaluate';
import { opsAlertsRepo, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import { currentTraceId, type Logger } from '@marsa/observability';

// ops.alerts_check (07 §5), every 5 minutes: evaluate the thresholds, notify the operator of new alerts
// and reminders (at most every 30 minutes per alert), and of alerts that cleared. Sends go through
// internalNotify to the operator alert address only (D4). WhatsApp to the operator arrives with the
// WhatsApp adapter (M4).

export const ALERTS_JOB = 'ops.alerts_check' satisfies JobName;

export interface AlertsDeps {
  system: () => SystemDb;
  clock: Clock;
  notifier: Notifier;
  thresholds: OpsThresholds;
  /** APP_URL, for absolute links in emails. */
  appUrl: string;
  log: Logger;
}

export function alertsCheckJob(deps: AlertsDeps) {
  const send = async (
    title: string,
    paragraphs: string[],
    link: string,
    tenantId: string | null,
  ): Promise<boolean> => {
    try {
      // The tenant lets internalNotify hold the email for a demo company or one being deleted.
      await deps.notifier.notify({
        tenantId,
        recipients: [{ operatorAlert: true }],
        channels: ['email'],
        kind: 'system',
        title,
        email: {
          subject: title,
          heading: title,
          paragraphs,
          action: { label: 'Open the operator console', url: new URL(link, deps.appUrl).toString() },
        },
        traceId: currentTraceId(),
      });
      return true;
    } catch (err) {
      // An unconfigured or failing mailer must not stop the check: the alert stays unsent and is retried
      // on the next run.
      deps.log.warn({ event: 'ops.alert.send_failed', err });
      return false;
    }
  };
  const describe = (c: AlertCondition) => [c.message, `Value: ${c.value}. Threshold: ${c.threshold}.`];

  return async () => {
    const system = deps.system();
    const now = deps.clock.now();
    const conditions = evaluateAlerts(
      await opsAlertsRepo.alertSnapshot(system, now, deps.thresholds),
      deps.thresholds,
    );
    const plan = planAlerts(await opsAlertsRepo.activeAlerts(system), conditions, now, (c) =>
      refireMinutesFor(c, deps.thresholds),
    );
    for (const c of plan.notify) {
      // State first, then the send, then the mark: a failure after sending cannot cause a second send on
      // a retry of this job, and a failed send stays "not sent" for the next run.
      await opsAlertsRepo.saveFiring(system, c, now, null);
      const label = c.severity === 'critical' ? 'Alert' : 'Warning';
      const sent = await send(`${label}: ${c.message}`, describe(c), c.link, c.tenantId);
      if (sent) await opsAlertsRepo.markNotified(system, c.key, now);
      deps.log.warn({ event: 'ops.alert.fired', alert: c.key, severity: c.severity, sent });
    }
    for (const c of plan.quiet) await opsAlertsRepo.saveFiring(system, c, now, null);
    for (const stored of plan.resolve) {
      const row = await opsAlertsRepo.getAlert(system, stored.key);
      await opsAlertsRepo.resolveAlert(system, stored.key, now);
      // Only an alert the operator received gets a "Resolved" message. A failed "Resolved" send is logged
      // and not retried: the alert has cleared and the console shows it resolved.
      if (row?.lastNotifiedAt)
        await send(`Resolved: ${row.message}`, ['This alert has cleared.'], row.link ?? '/ops', row.tenantId);
      deps.log.info({ event: 'ops.alert.resolved', alert: stored.key });
    }
  };
}
