import type { CrewRoleKey } from '@marsa/core/crew';

// Every queue the worker runs (04-architecture §5), with its retry policy. The worker creates the queues
// from this table, the job wrapper reads the retry limit, and the operator console uses it to tell
// "retrying" from "failed" and to refuse re-runs that could send twice.

export interface JobDefinition {
  retryLimit: number;
  /** Seconds before the first retry; with `retryBackoff` it doubles each time. */
  retryDelay?: number;
  retryBackoff?: boolean;
  /** Seconds before an active job is considered stuck. */
  expireInSeconds: number;
  /** Cron (UTC) for system-wide schedules; per-tenant schedules live in the `schedules` table. */
  cron?: string;
  /** Records only failures in job_events (frequent housekeeping). */
  quiet?: boolean;
  /** Re-running would repeat an external side effect: the console never re-runs it (07 §4.2). */
  noRerun?: boolean;
  /** The crew member who runs it: a failure shows on Mission Control as "needs attention" (02 §2.4). */
  crewRoleKey?: CrewRoleKey;
  /**
   * pg-boss queue policy. `stately` keeps one queued and one running job per singleton key: runs for one
   * subject never overlap, and sends while one waits fold into it.
   */
  policy?: 'standard' | 'stately';
  /**
   * Jobs of this queue one worker runs at once (default 1). B282: in a live demo several people email at
   * the same moment; reading and pricing one after the other left the last card minutes behind. The AI
   * layer still caps concurrent calls (AI_MAX_CONCURRENCY), and each handler is safe to run twice.
   */
  concurrency?: number;
}

export const JOBS = {
  'worker.heartbeat': { retryLimit: 0, expireInSeconds: 60, cron: '* * * * *', quiet: true },
  'ops.alerts_check': { retryLimit: 1, expireInSeconds: 120, cron: '*/5 * * * *' },
  'eval.run': { retryLimit: 0, expireInSeconds: 3600 },
  // Three attempts in all (02 §2.5.3), 30 s then 60 s apart.
  'approval.execute': {
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 300,
    noRerun: true,
  },
  'approvals.expire': { retryLimit: 1, expireInSeconds: 120, cron: '5 * * * *' },
  // 02 §3.1 step 1: the 2-minute poll fans out per mailbox; Graph webhooks queue the same job.
  'mail.sync': {
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: 300,
    cron: '*/2 * * * *',
    quiet: true,
    crewRoleKey: 'operations_coordinator',
  },
  // B102: the shared forwarding mailbox (IMAP), every 2 minutes and from /ops "Check forwarded mail now".
  // One run at a time: two readers would race on the same UIDs.
  'forwarding.sync': {
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: 600,
    cron: '*/2 * * * *',
    quiet: true,
    policy: 'stately',
    crewRoleKey: 'operations_coordinator',
  },
  'mail.batch_summary': { retryLimit: 1, expireInSeconds: 120, quiet: true },
  'messages.recover': { retryLimit: 1, expireInSeconds: 120, cron: '*/10 * * * *', quiet: true },
  // 06 §15, 07 §3.2: AI call inputs and raw emails past each tenant's retention, nightly (01:40 UTC).
  // 02 §3.1: a WhatsApp Cloud message, fetched and routed off the webhook's request (04 §4).
  'whatsapp.inbound': { retryLimit: 5, retryDelay: 30, retryBackoff: true, expireInSeconds: 300 },
  'retention.purge': { retryLimit: 2, expireInSeconds: 1800, cron: '40 1 * * *' },
  'graph.subscriptions_renew': { retryLimit: 1, expireInSeconds: 600, cron: '17 */12 * * *' },
  // 02 §3.1 edge case 13: an AI outage retries 5 times over about 30 minutes; nothing is lost.
  'message.received': {
    concurrency: 3,
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 300,
    crewRoleKey: 'operations_coordinator',
  },
  'approvals.recover': { retryLimit: 1, expireInSeconds: 120, cron: '*/5 * * * *', quiet: true },
  // 02 §2.5.1: a quote request two business hours old, or a chase now within 48 hours, becomes urgent.
  'approvals.reprioritise': { retryLimit: 1, expireInSeconds: 120, cron: '*/15 * * * *', quiet: true },
  // 02 §3.2: reading a file (an AI outage retries like message.received) and the cross-check after it.
  'document.extract': {
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 900,
    crewRoleKey: 'documentation_officer',
  },
  // 02 §3.4: one supplier invoice file (an AI outage retries); the day's batch of clean ones (D8).
  'invoice.process': {
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 900,
    crewRoleKey: 'accounts_payable_officer',
  },
  // "Ask supplier to correct": drafts the supplier email for approval (the AI words it; code's own
  // wording when the AI is down, so no long retries).
  'invoice.ask_supplier': {
    retryLimit: 2,
    retryDelay: 15,
    expireInSeconds: 300,
    crewRoleKey: 'accounts_payable_officer',
  },
  'invoices.batch_ready': {
    retryLimit: 1,
    expireInSeconds: 300,
    cron: '*/15 * * * *',
    quiet: true,
    crewRoleKey: 'accounts_payable_officer',
  },
  // FEATURES-WOW §6: one status email or arrival notice / delivery order read into milestones (an AI
  // outage retries like document.extract).
  'tracking.read': {
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 300,
    crewRoleKey: 'operations_coordinator',
  },
  // B281: a rate sheet that arrived by email, read and offered as "Import this rate sheet?" (an AI outage
  // retries like document.extract).
  'ratesheet.propose': {
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'pricing_officer',
  },
  // The free-time watch: demurrage and detention clocks, alerts at 3, 1 and 0 days (hourly, every tenant).
  'tracking.free_time_scan': {
    retryLimit: 2,
    retryDelay: 60,
    expireInSeconds: 900,
    cron: '25 * * * *',
    quiet: true,
    crewRoleKey: 'shipment_controller',
  },
  // One run per shipment at a time (review M4): send with singletonKey `check:{shipmentId}`.
  'shipment.check_documents': {
    policy: 'stately',
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 300,
    crewRoleKey: 'documentation_officer',
  },
  // 02 §3.5: every 5 minutes, the brief goes to each tenant whose local brief time has come (once a day).
  'brief.compose_and_send': {
    retryLimit: 2,
    retryDelay: 60,
    expireInSeconds: 600,
    cron: '*/5 * * * *',
    quiet: true,
    crewRoleKey: 'chief_of_staff',
  },
  // 02 §2.16: a tenant user's WhatsApp message to the Chief of Staff (the owner's reply to the brief).
  'brief.owner_reply': {
    retryLimit: 3,
    retryDelay: 20,
    retryBackoff: true,
    expireInSeconds: 300,
    crewRoleKey: 'chief_of_staff',
  },
  // 02 §2.12, §3.5: hourly per tenant: last week's report on the report day after 06:00, last month's on the
  // 1st, and yesterday's metric snapshot (metrics.rollup). A payload with a period composes that one now.
  'reports.compose': {
    retryLimit: 2,
    retryDelay: 120,
    expireInSeconds: 900,
    cron: '10 * * * *',
    quiet: true,
    crewRoleKey: 'chief_of_staff',
  },
  // 02 §3.6: a quote request priced into a draft reply (an AI outage retries).
  'quote.price': {
    concurrency: 3,
    retryLimit: 4,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'pricing_officer',
  },
  // 02 §4.1: a confirmed rule (cheapest first for a customer) drafts that customer's waiting quotes again.
  'quote.redraft_for_rule': {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'pricing_officer',
  },
  // 02 §3.7: partner rate requests for a quote, a partner's reply, and the deadlines every 15 minutes.
  'rates.request': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'procurement_officer',
  },
  // M14 rate memory: past emails read for prices only. One reader per import at a time (`stately`, keyed by
  // the import): each run reads one bounded page and queues the next.
  'mail.backfill': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 900,
    policy: 'stately',
    crewRoleKey: 'pricing_officer',
  },
  'history.import': {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 900,
    policy: 'stately',
    crewRoleKey: 'pricing_officer',
  },
  'rates.observe': {
    retryLimit: 4,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'pricing_officer',
  },
  'rates.reextract': { retryLimit: 1, expireInSeconds: 900, crewRoleKey: 'pricing_officer' },
  // A busy forwarder's 90 days is hundreds of requests at an AI call each (about 15 s, four at once).
  'shadow.run': { retryLimit: 0, expireInSeconds: 4 * 3600, crewRoleKey: 'pricing_officer' },
  'rates.parse_reply': {
    retryLimit: 4,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'procurement_officer',
  },
  // B252: a person's pick among the offers re-prices the quote; a supplier added to a waiting batch.
  'rates.use_offer': {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'pricing_officer',
  },
  // B260: a person's change to the leg plan before the requests go out.
  'rates.replan': {
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: 600,
    crewRoleKey: 'procurement_officer',
  },
  'rates.add_supplier': {
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: 600,
    crewRoleKey: 'procurement_officer',
  },
  // B271: a person sends a supplier's request to another of its contacts before the batch is approved.
  'rates.change_contact': {
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: 600,
    crewRoleKey: 'procurement_officer',
  },
  // M16 (B264): a carrier advisory read, then its customer notices and revised quotes drafted once.
  'advisory.read': {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'shipment_controller',
  },
  'advisory.draft': {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 900,
    crewRoleKey: 'shipment_controller',
  },
  // B259: supplier replies in a demo company, planned once its batch is "sent", each delivered at its time.
  'demo.supplier_replies': {
    retryLimit: 2,
    retryDelay: 10,
    expireInSeconds: 300,
    crewRoleKey: 'procurement_officer',
  },
  'demo.deliver_reply': {
    retryLimit: 3,
    retryDelay: 10,
    expireInSeconds: 300,
    crewRoleKey: 'procurement_officer',
  },
  'rates.deadline_check': {
    retryLimit: 2,
    retryDelay: 60,
    expireInSeconds: 600,
    cron: '*/15 * * * *',
    quiet: true,
    crewRoleKey: 'procurement_officer',
  },
  // 02 §3.3: the hourly scan of missing documents (every tenant), or one shipment's when a payload names it.
  'requirements.scan': {
    retryLimit: 2,
    retryDelay: 60,
    expireInSeconds: 900,
    cron: '20 * * * *',
    quiet: true,
    crewRoleKey: 'shipment_controller',
  },
  // 02 §3.8: follow-ups for sent quotes nobody answered and expiry, every tenant hourly from 09:00 local.
  'quotes.followup_scan': {
    retryLimit: 2,
    retryDelay: 60,
    expireInSeconds: 900,
    cron: '5 * * * *',
    quiet: true,
    crewRoleKey: 'sales_coordinator',
  },
  // A customer's answer to a quote, from the Operations Coordinator.
  'quotes.reply_received': {
    retryLimit: 4,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'sales_coordinator',
  },
  // 02 §3.9: a customer's WhatsApp, answered 20 seconds after the last message of a burst.
  'concierge.reply': {
    retryLimit: 4,
    retryDelay: 15,
    retryBackoff: true,
    expireInSeconds: 300,
    crewRoleKey: 'customer_service_officer',
  },
  // Customers gone quiet: drafted on Mondays (D8), checked hourly so a missed hour catches up.
  'customers.dormant_scan': {
    retryLimit: 2,
    retryDelay: 300,
    expireInSeconds: 1800,
    cron: '35 * * * *',
    quiet: true,
    crewRoleKey: 'sales_coordinator',
  },
  // 02 §3.10: daily from 06:00 local (the hourly run acts in that hour), or one shipment on demand.
  'margin.scan_closing': {
    retryLimit: 3,
    retryDelay: 120,
    retryBackoff: true,
    expireInSeconds: 1800,
    cron: '20 * * * *',
    quiet: true,
    crewRoleKey: 'cost_controller',
  },
  // 02 §3.11: working days at 10:00 local (the hourly run acts in that hour).
  'ar.overdue_scan': {
    retryLimit: 3,
    retryDelay: 120,
    retryBackoff: true,
    expireInSeconds: 1800,
    cron: '10 * * * *',
    quiet: true,
    crewRoleKey: 'credit_controller',
  },
  'ar.read_reply': {
    retryLimit: 4,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    crewRoleKey: 'credit_controller',
  },
  // 02 §3.12: an upload read and mapped; a confirmed mapping priced (5,000 lanes stay in one job).
  'tender.parse': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 900,
    crewRoleKey: 'tender_analyst',
  },
  'tender.price': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 3600,
    crewRoleKey: 'tender_analyst',
  },
  // 02 §3.13: a knowledge source read, chunked and embedded.
  'knowledge.ingest': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 1800,
    crewRoleKey: 'knowledge_officer',
  },
  // 02 §4.1: nightly at 02:00 local (the hourly run acts in that hour), rules proposed for confirmation.
  'memory.detect_patterns': {
    retryLimit: 2,
    retryDelay: 300,
    expireInSeconds: 1800,
    cron: '50 * * * *',
    quiet: true,
  },
} as const satisfies Record<string, JobDefinition>;

export type JobName = keyof typeof JOBS;

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOBS, name);
}

export function jobDefinition(name: string): JobDefinition | null {
  return isJobName(name) ? JOBS[name] : null;
}

/** The crew member a job belongs to, or null for system jobs. */
export function crewOfJob(name: string): CrewRoleKey | null {
  return jobDefinition(name)?.crewRoleKey ?? null;
}
