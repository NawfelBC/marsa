import { CREW, PACKAGES, isRoleInPackage } from '@marsa/core/crew';
import { CLIENT_ROLES, CREW_MODES } from '@marsa/core/enums';
import { ROLE_LABELS } from '@marsa/core/roles';
import { debugLoggingActive } from '@marsa/core/rules';
import { clockTime } from '@marsa/core/metrics';
import { DEFAULT_MONTHLY_AI_BUDGET_USD } from '@marsa/core/ops/alerts';
import { importsInProgress } from '@marsa/core/rate-memory';
import {
  asOperator,
  forTenant,
  forwardingRepo,
  opsConsoleRepo,
  opsRepo,
  rateMemoryRepo,
  systemContext,
  tenantAdminRepo,
  tenantsRepo,
} from '@marsa/db';
import { DEMO_TENANT } from '@marsa/fixtures';
import { currentTraceId } from '@marsa/observability';
import {
  Badge,
  Breadcrumbs,
  Button,
  DataTable,
  DateInput,
  Fact,
  FactsStrip,
  Input,
  Label,
  Panel,
  Section,
  Select,
  StatusDot,
} from '@marsa/ui';
import { Info } from 'lucide-react';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { clock, db } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import { AutoRefresh } from '../../../_components/auto-refresh';
import { ImportStatus } from '../../../_components/import-status';
import { OpsHead } from '../../_components/ops-head';
import { TenantHealth } from '../../_components/tenant-health';
import { tenantCards, thresholds } from '../../_lib/overview';
import { ViewAsButton } from '../../_components/view-as-button';
import { demoPresenter } from '../../_lib/demo';
import { opsAgo, opsShort, opsTime } from '../../_lib/format';
import { shadowRunActive, shadowRunBlock, shadowRunStalled } from '../../_lib/shadow-run';
import {
  cancelTenantDeletionAction,
  disconnectAction,
  inviteLinkAction,
  inviteTenantUserAction,
  reextractRatesAction,
  runGoldenTestAction,
  saveCompanyDomainsAction,
  saveConnectionAction,
  saveForwardingAction,
  saveOperatorSettingsAction,
  setAiBudgetAction,
  setCrewModeOpsAction,
  setPackageAction,
  scheduleTenantDeletionAction,
  shadowRunAction,
} from '../actions';
import { OpsForm } from '../forms';
import { ImportUpload } from '../../../app/settings/connections/forms';

const MODE_LABELS = { off: 'Off', draft_only: 'Draft only', normal: 'Normal' } as const;
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
// The baseline's two words in plain text; the action reads them back either way.
const BASELINE_WORDS: Record<string, string> = { not_measured: 'Not measured', spot_checks: 'Spot checks' };
const baselineText = (v: unknown) => (v === undefined ? '' : (BASELINE_WORDS[String(v)] ?? String(v)));
const DAY_LABELS: Record<(typeof DAYS)[number], string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};
const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const firstName = (name: string) => name.split(' ')[0] ?? name;

// One tenant (02 §2.17, 07 §4.8, design/screens/OpsTenant): its figures, crew and modes (D9), users with
// "View as", the operator's settings and the stored settings; beside them the connections, the AI budget
// and the danger zone (demo reset, delete company). Every change is the operator's and audited.

export default async function TenantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requireOperator();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const tenant = await opsRepo.getTenantForOps(op, id.data);
  if (!tenant) notFound();
  const scope = forTenant(db(), systemContext(tenant.id, currentTraceId()));
  const now = clock.now();
  const [users, crew, rules, connections, overview, memory, imports, shadow, shadowJob, ownDomains] =
    await Promise.all([
      opsRepo.listTenantUsersForOps(op, tenant.id),
      tenantsRepo.listCrew(scope),
      tenantsRepo.getRules(scope),
      tenantsRepo.listConnections(scope),
      opsConsoleRepo.overview(op, now),
      rateMemoryRepo.memoryStats(scope),
      rateMemoryRepo.listImports(scope, 10),
      rateMemoryRepo.shadowReports(scope, 5),
      rateMemoryRepo.shadowRunState(scope),
      rateMemoryRepo.companyDomains(scope),
    ]);
  const row = overview.find((r) => r.id === tenant.id);
  // Prices still being read, or a shadow run already under way: the buttons wait, and so do the actions.
  const reading = importsInProgress(imports, now);
  const shadowRunning = shadowRunActive(shadowJob, now);
  const shadowSilent = shadowRunStalled(shadowJob, now);
  const shadowWait = shadowRunBlock({ imports, shadow: shadowJob }, now);
  const card = row ? (tenantCards([row], now, thresholds())[0] ?? null) : null;
  const forwardingConn = connections.find((c) => c.kind === 'forwarding' && c.status === 'connected');
  const forwarding = forwardingConn ? forwardingRepo.forwardingConfig(forwardingConn.config) : null;
  const ai = tenant.aiConfig as {
    monthlyBudgetUsd?: number;
    holdLiftedUntil?: string;
    models?: { fast?: string; smart?: string };
  };
  const hidden = { tenantId: tenant.id };
  // The demo company is reset, never deleted (B225).
  const canonicalDemo = tenant.isDemo && tenant.slug === DEMO_TENANT.slug;
  const deletionDue = tenant.deletionScheduledAt
    ? new Date(tenant.deletionScheduledAt.getTime() + tenantAdminRepo.TENANT_DELETION_GRACE_DAYS * 86_400_000)
    : null;
  const metrics = rules.baseline.metrics as Record<string, unknown>;
  const reply = metrics.medianFirstReplySeconds;
  const active = users.filter((u) => u.isActive && u.hasPassword);
  // "View as" the presenter on the demo, else the owner.
  const viewAs =
    (tenant.isDemo ? demoPresenter(active) : null) ??
    active.find((u) => u.role === 'owner') ??
    active[0] ??
    null;
  const debugOn = debugLoggingActive(rules, now);
  const hired = crew.filter((c) => isRoleInPackage(c.roleKey, tenant.package));
  const holdLifted = ai.holdLiftedUntil && new Date(ai.holdLiftedUntil) > now;

  return (
    <>
      <OpsHead
        stacked
        above={<Breadcrumbs items={[{ label: 'Tenants', href: '/ops/tenants' }, { label: tenant.name }]} />}
        title={tenant.name}
        meta={
          <span className="ops-name">
            {tenant.isDemo ? <Badge tone="info">Demo</Badge> : <Badge tone="muted">Client</Badge>}
            {deletionDue ? <Badge tone="crit">Deleting after {opsTime(deletionDue)}</Badge> : null}
            <Badge tone="muted">{capitalised(tenant.package)}</Badge>
            <span>
              <span className="mono">{tenant.slug}</span> · {rules.general.timezone} · workday from{' '}
              {rules.general.workdayStart}
            </span>
          </span>
        }
        actions={
          <>
            <Button href={`/ops/audit?tenant=${tenant.id}`} variant="ghost">
              Audit log
            </Button>
            <Button href={`/ops/ai-calls?tenant=${tenant.id}`} variant="ghost">
              AI calls
            </Button>
            {viewAs ? (
              <ViewAsButton userId={viewAs.id} label={`View as ${viewAs.name}`} variant="primary" size="md" />
            ) : null}
          </>
        }
      />
      <div className="panel ops-strip ops-note">
        <Info size={15} aria-hidden />
        <span>
          &ldquo;View as&rdquo; writes <span className="mono">operator.impersonation_started</span> to the
          audit log and shows a banner for up to 2 hours. Everything you do is recorded as the operator.
        </span>
      </div>

      <FactsStrip>
        <Fact label="Crew" value={`${row?.crewHired ?? 0} hired`} />
        <Fact label="Users" value={users.length} />
        <Fact label="Approvals pending" value={row?.pendingApprovals ?? 0} />
        <Fact label="Oldest pending" value={row?.oldestPendingAt ? opsAgo(row.oldestPendingAt, now) : '—'} />
        <Fact label="AI spend · month" value={`USD ${(row?.spendMonthUsd ?? 0).toFixed(2)}`} />
        <Fact
          label="Monthly AI budget"
          value={`USD ${ai.monthlyBudgetUsd ?? DEFAULT_MONTHLY_AI_BUDGET_USD}`}
        />
      </FactsStrip>

      <div className="ops-cols">
        <div className="ops-col-main">
          <Section
            title="Crew members"
            action={
              <span className="meta">
                Modes go up only from here (D9): Normal sends what a person approved; Draft only prepares text
                to copy
              </span>
            }
          >
            <div className="ops-filters">
              <OpsForm action={setPackageAction} hidden={hidden} submit="Save package" inline>
                <Label label="Package" hideLabel>
                  <Select
                    name="package"
                    defaultValue={tenant.package}
                    options={PACKAGES.map((p) => ({ value: p, label: `${capitalised(p)} package` }))}
                  />
                </Label>
              </OpsForm>
              {tenant.isDemo ? null : (
                <OpsForm
                  action={runGoldenTestAction}
                  hidden={hidden}
                  submit="Run the golden test (live)"
                  inline
                  confirm={{
                    title: 'Run the golden test on the live model?',
                    description:
                      'Every golden suite of the hired crew runs on Gemini under this company. It costs a few dollars and takes some minutes.',
                  }}
                />
              )}
            </div>
            <Panel>
              <DataTable
                caption="Crew modes"
                rows={hired}
                rowKey={(c) => c.roleKey}
                empty="No crew in this package."
                columns={[
                  { key: 'role', header: 'Crew member', strong: true, render: (c) => CREW[c.roleKey].title },
                  {
                    key: 'package',
                    header: 'Package',
                    render: (c) => capitalised(PACKAGES.find((p) => isRoleInPackage(c.roleKey, p)) ?? '—'),
                  },
                  {
                    key: 'mode',
                    header: 'Mode',
                    render: (c) => (
                      <OpsForm
                        action={setCrewModeOpsAction}
                        hidden={{ ...hidden, roleKey: c.roleKey }}
                        submit="Set"
                        inline
                        submitName={`Set ${CREW[c.roleKey].title}'s mode`}
                      >
                        <Select
                          aria-label={`Mode of ${CREW[c.roleKey].title}`}
                          name="mode"
                          defaultValue={c.mode}
                          options={CREW_MODES.map((m) => ({ value: m, label: MODE_LABELS[m] }))}
                        />
                      </OpsForm>
                    ),
                  },
                ]}
              />
            </Panel>
          </Section>

          <Section
            title="Users"
            action={<span className="meta">View as a user to see the app as they do</span>}
          >
            <Panel>
              <DataTable
                caption={`Users of ${tenant.name}`}
                rows={users}
                rowKey={(u) => u.id}
                columns={[
                  { key: 'name', header: 'Name', strong: true, render: (u) => u.name },
                  { key: 'email', header: 'Email', mono: true, render: (u) => u.email },
                  { key: 'role', header: 'Role', render: (u) => ROLE_LABELS[u.role] },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (u) =>
                      u.isActive && !u.hasPassword ? (
                        <StatusDot tone="warn">Invited</StatusDot>
                      ) : u.isActive ? (
                        <StatusDot tone="ok">Active</StatusDot>
                      ) : (
                        <StatusDot tone="muted">Deactivated</StatusDot>
                      ),
                  },
                  {
                    key: 'view',
                    header: <span className="sr-only">Actions</span>,
                    align: 'right',
                    render: (u) =>
                      u.isActive && !u.hasPassword ? (
                        <OpsForm
                          action={inviteLinkAction}
                          hidden={{ ...hidden, userId: u.id }}
                          submit="Get invite link"
                          inline
                        />
                      ) : u.isActive ? (
                        <ViewAsButton userId={u.id} firstName={firstName(u.name)} variant="ghost" />
                      ) : null,
                  },
                ]}
              />
            </Panel>
            <Panel padded>
              <OpsForm action={inviteTenantUserAction} hidden={hidden} submit="Invite user" inline>
                <Label label="Name">
                  <Input name="name" required />
                </Label>
                <Label label="Email">
                  <Input name="email" type="email" required />
                </Label>
                <Label label="Role">
                  <Select
                    name="role"
                    defaultValue="owner"
                    options={CLIENT_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
                  />
                </Label>
              </OpsForm>
            </Panel>
          </Section>

          <Section
            title="Operator settings"
            action={<span className="meta">Only you change these (02 §2.2); clients see them read-only</span>}
          >
            <Panel padded>
              <OpsForm
                action={saveOperatorSettingsAction}
                hidden={hidden}
                submit="Save operator settings"
                variant="primary"
              >
                <label className="check">
                  <input
                    type="checkbox"
                    name="outboundKillSwitch"
                    defaultChecked={rules.operator.outboundKillSwitch}
                  />
                  <span>
                    <strong>Outbound kill switch</strong>: the executor refuses every external send while on
                  </span>
                </label>
                <label className="check">
                  <input type="checkbox" name="debugLogging" defaultChecked={debugOn} />
                  <span>
                    <strong>Debug logs</strong> for this company for 24 hours (07 §2.2)
                    {debugOn && rules.operator.debugLoggingUntil
                      ? `: on until ${clockTime(new Date(rules.operator.debugLoggingUntil), 'Asia/Dubai')} GST`
                      : ''}
                  </span>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    name="allowPolicyApprovals"
                    defaultChecked={rules.approvals.policies.allowPolicyApprovals}
                  />
                  <span>Allow the client to switch on policy approvals</span>
                </label>
                <div className="ops-fields">
                  <Label label="WhatsApp support number">
                    <Input
                      name="whatsappSupportNumber"
                      defaultValue={rules.operator.whatsappSupportNumber ?? ''}
                      placeholder="+971501234567"
                    />
                  </Label>
                  <Label label="Quality review day">
                    <Select
                      name="qualityReviewDay"
                      defaultValue={rules.operator.qualityReviewDay}
                      options={DAYS.map((d) => ({ value: d, label: DAY_LABELS[d] }))}
                    />
                  </Label>
                  <Label label="AI inputs kept (days)">
                    <Input
                      name="aiCallInputsDays"
                      type="number"
                      min={1}
                      defaultValue={rules.dataRetention.aiCallInputsDays}
                    />
                  </Label>
                  <Label label="Raw emails kept (days)">
                    <Input
                      name="rawEmailDays"
                      type="number"
                      min={1}
                      defaultValue={rules.dataRetention.rawEmailDays}
                    />
                  </Label>
                </div>
                <h3 className="h3">Diagnostic baseline (Reports › Before and after)</h3>
                <div className="ops-fields">
                  <Label label="Measured from">
                    <DateInput name="measuredFrom" defaultValue={rules.baseline.measuredFrom} />
                  </Label>
                  <Label label="Measured to">
                    <DateInput name="measuredTo" defaultValue={rules.baseline.measuredTo} />
                  </Label>
                  <Label label="Median first reply (minutes)">
                    <Input
                      name="medianFirstReplyMinutes"
                      defaultValue={
                        typeof reply === 'number' ? String(Math.round(reply / 60)) : baselineText(reply)
                      }
                    />
                  </Label>
                  <Label label="Answered the same day (%)">
                    <Input
                      name="answeredSameDayPercent"
                      defaultValue={baselineText(metrics.answeredSameDayPercent)}
                    />
                  </Label>
                  <Label label="Quotes followed up (%)">
                    <Input name="followedUpPercent" defaultValue={baselineText(metrics.followedUpPercent)} />
                  </Label>
                  <Label label="Document errors caught">
                    <Input
                      name="documentErrorsCaught"
                      defaultValue={baselineText(metrics.documentErrorsCaught)}
                      placeholder="A number, or Not measured"
                    />
                  </Label>
                  <Label label="Invoices checked (%)">
                    <Input
                      name="invoicesCheckedPercent"
                      defaultValue={baselineText(metrics.invoicesCheckedPercent)}
                      placeholder="A number, or Spot checks"
                    />
                  </Label>
                </div>
              </OpsForm>
            </Panel>
          </Section>

          <Section
            title="Settings"
            action={<span className="meta">Read-only · every default filled in</span>}
          >
            <details className="panel sec">
              <summary>
                <span>Show settings JSON</span>
              </summary>
              <pre className="code flush" tabIndex={0} aria-label="Settings JSON">
                {JSON.stringify(rules, null, 2)}
              </pre>
            </details>
          </Section>
        </div>

        <div className="ops-col-side">
          {card ? <TenantHealth card={card} now={now} /> : null}

          <Section title="Connections">
            <Panel>
              {connections.length === 0 ? (
                <div className="ctl">
                  <span className="meta">
                    Nothing connected yet. The client connects Microsoft 365 from Settings.
                  </span>
                </div>
              ) : (
                connections.map((c) => (
                  <div className="ctl" key={c.id}>
                    <div>
                      <b>{c.displayName}</b>
                      <span className="d mono">{c.kind}</span>
                      {c.lastError ? <span className="err">{c.lastError}</span> : null}
                    </div>
                    <div className="ops-btns">
                      <StatusDot
                        tone={c.status === 'connected' ? 'ok' : c.status === 'error' ? 'crit' : 'muted'}
                      >
                        {capitalised(c.status.replaceAll('_', ' '))}
                      </StatusDot>
                      {c.status === 'connected' ? (
                        <OpsForm
                          action={disconnectAction}
                          hidden={{ ...hidden, connectionId: c.id }}
                          submit="Disconnect"
                          variant="ghost"
                          inline
                          confirm={{
                            title: `Disconnect ${c.displayName}?`,
                            description:
                              'Marsa stops using it for this tenant. Connecting again needs the credentials again.',
                          }}
                        />
                      ) : null}
                    </div>
                  </div>
                ))
              )}
              <details className="sec">
                <summary>
                  <span>{forwarding ? 'Email forwarding (pilots)' : 'Set up email forwarding'}</span>
                  <span className="meta">{forwarding?.address ?? 'Off'}</span>
                </summary>
                <div className="ops-ctl-form">
                  <OpsForm
                    action={saveForwardingAction}
                    hidden={hidden}
                    submit={forwarding ? 'Save forwarding' : 'Turn on forwarding'}
                  >
                    <span className="meta">
                      Create the alias in Spacemail on pilot@usemarsa.com first. Only these senders may
                      forward; anything else goes to Rejected.
                    </span>
                    <Label label="Alias">
                      <Input
                        name="address"
                        type="email"
                        required
                        defaultValue={forwarding?.address ?? ''}
                        placeholder="company@usemarsa.com"
                      />
                    </Label>
                    <Label label="Allowed sender domains">
                      <Input
                        name="allowedSenderDomains"
                        defaultValue={forwarding?.allowedSenderDomains.join(', ') ?? ''}
                        placeholder="company.ae"
                      />
                    </Label>
                    <Label label="Other allowed addresses">
                      <Input
                        name="allowedSenderAddresses"
                        defaultValue={forwarding?.allowedSenderAddresses.join(', ') ?? ''}
                        placeholder="owner@gmail.com"
                      />
                    </Label>
                  </OpsForm>
                </div>
              </details>
              <details className="sec">
                <summary>
                  <span>Set up Zoho Books</span>
                  <span className="meta">Credentials stored encrypted</span>
                </summary>
                <div className="ops-ctl-form">
                  <OpsForm
                    action={saveConnectionAction}
                    hidden={{ ...hidden, kind: 'zoho_books' }}
                    submit="Connect Zoho Books"
                  >
                    <Label label="Client id">
                      <Input name="clientId" required autoComplete="off" />
                    </Label>
                    <Label label="Client secret">
                      <Input name="clientSecret" type="password" required autoComplete="off" />
                    </Label>
                    <Label label="Refresh token">
                      <Input name="refreshToken" type="password" required autoComplete="off" />
                    </Label>
                    <Label label="Organisation id">
                      <Input name="organizationId" required />
                    </Label>
                    <Label label="Data centre">
                      <Select
                        name="apiDomain"
                        defaultValue="com"
                        options={['com', 'eu', 'in', 'com.au', 'sa'].map((d) => ({ value: d, label: d }))}
                      />
                    </Label>
                  </OpsForm>
                </div>
              </details>
              <details className="sec">
                <summary>
                  <span>Set up WhatsApp Business</span>
                  <span className="meta">Cloud API</span>
                </summary>
                <div className="ops-ctl-form">
                  <OpsForm
                    action={saveConnectionAction}
                    hidden={{ ...hidden, kind: 'whatsapp' }}
                    submit="Connect WhatsApp"
                  >
                    <Label label="Phone number id">
                      <Input name="phoneNumberId" required />
                    </Label>
                    <Label label="Business number">
                      <Input name="phoneNumber" required placeholder="+97140000000" />
                    </Label>
                    <Label label="Permanent access token">
                      <Input name="accessToken" type="password" required autoComplete="off" />
                    </Label>
                  </OpsForm>
                </div>
              </details>
            </Panel>
          </Section>

          <Section title="Past emails and rate memory">
            <Panel>
              <div className="ops-ctl-form ops-ctl-top">
                <ImportUpload actingAs={null} tenantId={tenant.id} />
              </div>
              <div className="ops-ctl-form">
                <OpsForm action={saveCompanyDomainsAction} hidden={hidden} submit="Save domains">
                  <span className="meta">
                    The company’s own email domains. An export without a Sent Items folder is told apart by
                    these: an email from one of them was sent by the company.
                  </span>
                  <Label label="Company email domains">
                    <Input
                      name="companyDomains"
                      defaultValue={ownDomains.join(', ')}
                      placeholder="company.ae, company.com"
                    />
                  </Label>
                </OpsForm>
              </div>
              {reading || shadowRunning ? <AutoRefresh seconds={4} /> : null}
              {imports.length > 0 ? (
                <DataTable
                  caption="Imports"
                  density="compact"
                  rows={imports}
                  rowKey={(i) => i.id}
                  columns={[
                    {
                      key: 'when',
                      header: 'Started',
                      mono: true,
                      render: (i) => i.startedAt.toISOString().slice(0, 16).replace('T', ' '),
                    },
                    { key: 'from', header: 'From', wrap: true, render: (i) => i.filename ?? i.source },
                    {
                      key: 'status',
                      header: 'Status',
                      wrap: true,
                      render: (i) => <ImportStatus row={i} now={now} />,
                    },
                    { key: 'read', header: 'Read', align: 'right', render: (i) => i.messagesRead },
                    { key: 'stored', header: 'Stored', align: 'right', render: (i) => i.messagesStored },
                    { key: 'rates', header: 'Rates', align: 'right', render: (i) => i.ratesObserved },
                    {
                      key: 'errors',
                      header: 'Errors',
                      wrap: true,
                      render: (i) =>
                        i.errors.length === 0
                          ? '-'
                          : i.errors
                              .slice(0, 3)
                              .map((e) => `${e.item ? `${e.item}: ` : ''}${e.message}`)
                              .join('; ') + (i.errors.length > 3 ? ` (+${i.errors.length - 3})` : ''),
                    },
                    {
                      key: 'again',
                      header: <span className="sr-only">Actions</span>,
                      render: (i) => (
                        <OpsForm
                          action={reextractRatesAction}
                          hidden={{ ...hidden, importId: i.id }}
                          submit="Re-run"
                          submitName={`Re-run the extraction of ${i.filename ?? i.source}`}
                          disabled={shadowRunning}
                          inline
                        />
                      ),
                    },
                  ]}
                />
              ) : null}
              <div className="ctl ops-ctl-stack">
                <div>
                  <b>Rate memory</b>
                  <span className="d">
                    {memory.observed} rates observed · {memory.confirmed} confirmed · {memory.dismissed}{' '}
                    dismissed
                    {memory.lastImportAt
                      ? ` · last import ${memory.lastImportAt.toISOString().slice(0, 10)}`
                      : ' · no import yet'}
                  </span>
                </div>
                <div className="ops-ctl-actions">
                  <OpsForm
                    action={shadowRunAction}
                    hidden={hidden}
                    submit="Shadow run"
                    variant="primary"
                    disabled={shadowWait !== null}
                    inline
                    confirm={{
                      title: 'Run the shadow-run report?',
                      description:
                        'Every past quote request is priced in a dry run and a PDF is made for you to download. Nothing is sent; it calls the AI once per request.',
                    }}
                  />
                  <OpsForm
                    action={reextractRatesAction}
                    hidden={hidden}
                    submit="Re-run extraction"
                    disabled={shadowWait !== null}
                    inline
                  />
                </div>
                {shadowWait ? (
                  <span className="d">{shadowWait}</span>
                ) : shadowSilent !== null && shadowJob?.state === 'running' ? (
                  <span className="d">
                    The shadow run started at {opsShort(shadowJob.since, now)} has made no progress for{' '}
                    {shadowSilent} minutes: it probably stopped (a restart or a deploy). Run it again.
                  </span>
                ) : shadowJob?.state === 'failed' ? (
                  <span className="d">
                    The last shadow run failed at {opsShort(shadowJob.at, now)}
                    {shadowJob.message ? `: ${shadowJob.message}` : ''}. Run it again, or see{' '}
                    <a className="lnk" href="/ops/jobs">
                      Jobs
                    </a>
                    .
                  </span>
                ) : null}
              </div>
              {shadow.length > 0 ? (
                <div className="ctl">
                  <div>
                    <b>Shadow-run reports</b>
                    <span className="d">Made from the company’s past emails; nothing was sent.</span>
                  </div>
                  <span className="ops-right stack" style={{ gap: 4 }}>
                    {shadow.map((f) => (
                      <a key={f.id} className="lnk" href={`/api/files/ops/${tenant.id}/${f.id}`}>
                        {f.filename}
                      </a>
                    ))}
                  </span>
                </div>
              ) : null}
            </Panel>
          </Section>

          <Section title="AI budget">
            <Panel>
              <div className="ctl">
                <div>
                  <b>Models</b>
                  <span className="d mono">ai_config.models</span>
                </div>
                <span className="mono ops-right">
                  {ai.models?.smart ?? 'smart: default'}
                  <br />
                  {ai.models?.fast ?? 'fast: default'}
                </span>
              </div>
              <div className="ctl">
                <div>
                  <b>Budget hold</b>
                  <span className="d">
                    {holdLifted
                      ? `Lifted until ${ai.holdLiftedUntil!.slice(0, 16).replace('T', ' ')} UTC`
                      : 'At 150% of the budget the AI stops until you lift the hold (06 §12)'}
                  </span>
                </div>
                <OpsForm
                  action={setAiBudgetAction}
                  hidden={{ ...hidden, liftHold: 'true' }}
                  submit="Lift for 24 h"
                  inline
                />
              </div>
              <div className="ops-ctl-form ops-ctl-top">
                <OpsForm action={setAiBudgetAction} hidden={hidden} submit="Save budget" inline>
                  <Label label="Monthly budget (USD)">
                    <Input
                      name="monthlyBudgetUsd"
                      type="number"
                      min={1}
                      defaultValue={ai.monthlyBudgetUsd ?? ''}
                      placeholder={String(DEFAULT_MONTHLY_AI_BUDGET_USD)}
                    />
                  </Label>
                </OpsForm>
              </div>
            </Panel>
          </Section>

          <Section title="Danger zone" className="ops-danger">
            <Panel>
              {tenant.isDemo ? (
                <div className="ctl">
                  <div>
                    <b>Reset demo data</b>
                    <span className="d">Demo tenants only · re-seeds and runs seed:verify</span>
                  </div>
                  <Button href={`/ops/demo?tenant=${tenant.id}`} variant="secondary" size="sm">
                    Reset
                  </Button>
                </div>
              ) : null}
              {canonicalDemo ? null : deletionDue ? (
                <div className="ctl">
                  <div>
                    <b>Deletion scheduled</b>
                    <span className="d">
                      Scheduled {opsTime(tenant.deletionScheduledAt)}. Its users cannot sign in and its crew
                      is held. Everything is deleted in the first nightly run after {opsTime(deletionDue)};
                      until then nothing is removed.
                    </span>
                  </div>
                  <OpsForm
                    action={cancelTenantDeletionAction}
                    hidden={hidden}
                    submit="Cancel deletion"
                    variant="primary"
                    inline
                  />
                </div>
              ) : (
                <div className="ops-ctl-form ops-ctl-top">
                  <OpsForm
                    action={scheduleTenantDeletionAction}
                    hidden={hidden}
                    submit="Delete company"
                    variant="danger"
                    confirm={{
                      title: `Delete ${tenant.name}?`,
                      description: `Its users are locked out and its crew stops now. In ${tenantAdminRepo.TENANT_DELETION_GRACE_DAYS} days its users, emails, files, quotes, shipments, rate memory and audit trail are deleted for good. Until then you can cancel and nothing is lost.`,
                    }}
                  >
                    <span className="meta">
                      Deletes the company and all its data, its history included, after a{' '}
                      {tenantAdminRepo.TENANT_DELETION_GRACE_DAYS}-day wait you can cancel.
                    </span>
                    <Label label={`Type ${tenant.name} to confirm`}>
                      <Input name="confirmName" required autoComplete="off" />
                    </Label>
                    <Label label="Your password">
                      <Input name="password" type="password" required autoComplete="current-password" />
                    </Label>
                  </OpsForm>
                </div>
              )}
            </Panel>
          </Section>
        </div>
      </div>
    </>
  );
}
