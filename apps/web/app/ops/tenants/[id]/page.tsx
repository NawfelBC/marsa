import { CREW, PACKAGES, isRoleInPackage } from '@marsa/core/crew';
import { CLIENT_ROLES, CREW_MODES } from '@marsa/core/enums';
import { ROLE_LABELS } from '@marsa/core/roles';
import { debugLoggingActive } from '@marsa/core/rules';
import { clockTime } from '@marsa/core/metrics';
import { asOperator, forTenant, forwardingRepo, opsRepo, systemContext, tenantsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import {
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  Chip,
  DataTable,
  Input,
  Label,
  PageHead,
  Select,
  Stack,
} from '@marsa/ui';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { clock, db } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import { startImpersonationAction } from '../../actions';
import {
  disconnectAction,
  inviteLinkAction,
  inviteTenantUserAction,
  runGoldenTestAction,
  saveConnectionAction,
  saveForwardingAction,
  saveOperatorSettingsAction,
  setAiBudgetAction,
  setCrewModeOpsAction,
  setPackageAction,
} from '../actions';
import { OpsForm } from '../forms';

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

export default async function TenantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requireOperator();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const tenant = await opsRepo.getTenantForOps(op, id.data);
  if (!tenant) notFound();
  const scope = forTenant(db(), systemContext(tenant.id, currentTraceId()));
  const [users, crew, rules, connections] = await Promise.all([
    opsRepo.listTenantUsersForOps(op, tenant.id),
    tenantsRepo.listCrew(scope),
    tenantsRepo.getRules(scope),
    tenantsRepo.listConnections(scope),
  ]);
  const forwardingConn = connections.find((c) => c.kind === 'forwarding' && c.status === 'connected');
  const forwarding = forwardingConn ? forwardingRepo.forwardingConfig(forwardingConn.config) : null;
  const ai = tenant.aiConfig as { monthlyBudgetUsd?: number; holdLiftedUntil?: string };
  const hidden = { tenantId: tenant.id };
  const metrics = rules.baseline.metrics as Record<string, unknown>;
  const reply = metrics.medianFirstReplySeconds;
  return (
    <>
      <Breadcrumbs items={[{ label: 'Tenants', href: '/ops/tenants' }, { label: tenant.name }]} />
      <PageHead
        eyebrow="Marsa operator"
        title={tenant.name}
        sub={`${tenant.slug} · ${capitalised(tenant.package)} package${tenant.isDemo ? ' · demo' : ''}`}
      />
      <Card as="section" aria-label="Package and crew">
        <Stack gap={12}>
          <CardHeader
            title="Package and crew"
            titleAs="h2"
            subtitle="Modes go up only from here (D9): Normal sends what a person approved; Draft only prepares text to copy."
          />
          <OpsForm action={setPackageAction} hidden={hidden} submit="Save package" inline>
            <Label label="Package">
              <Select
                name="package"
                defaultValue={tenant.package}
                options={PACKAGES.map((p) => ({ value: p, label: p[0]!.toUpperCase() + p.slice(1) }))}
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
          <DataTable
            caption="Crew modes"
            rows={crew.filter((c) => isRoleInPackage(c.roleKey, tenant.package))}
            rowKey={(c) => c.roleKey}
            columns={[
              { key: 'role', header: 'Crew member', wrap: true, render: (c) => CREW[c.roleKey].title },
              {
                key: 'mode',
                header: 'Mode',
                render: (c) => (
                  <OpsForm
                    action={setCrewModeOpsAction}
                    hidden={{ ...hidden, roleKey: c.roleKey }}
                    submit="Set"
                    inline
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
        </Stack>
      </Card>
      <Card as="section" aria-label="Operator settings">
        <Stack gap={12}>
          <CardHeader
            title="Operator settings"
            titleAs="h2"
            subtitle="Settings only you change (02 §2.2): clients see them read-only."
          />
          <OpsForm
            action={saveOperatorSettingsAction}
            hidden={hidden}
            submit="Save operator settings"
            variant="primary"
          >
            <label className="m-cluster" style={{ gap: 8 }}>
              <input
                type="checkbox"
                name="outboundKillSwitch"
                defaultChecked={rules.operator.outboundKillSwitch}
              />
              <span>
                <strong>Outbound kill switch</strong>: nothing external leaves this company while on
              </span>
            </label>
            <label className="m-cluster" style={{ gap: 8 }}>
              <input
                type="checkbox"
                name="debugLogging"
                defaultChecked={debugLoggingActive(rules, clock.now())}
              />
              <span>
                <strong>Debug logs</strong> for this company for 24 hours (07 §2.2)
                {debugLoggingActive(rules, clock.now()) && rules.operator.debugLoggingUntil
                  ? `: on until ${clockTime(new Date(rules.operator.debugLoggingUntil), 'Asia/Dubai')} GST`
                  : ''}
              </span>
            </label>
            <label className="m-cluster" style={{ gap: 8 }}>
              <input
                type="checkbox"
                name="allowPolicyApprovals"
                defaultChecked={rules.approvals.policies.allowPolicyApprovals}
              />
              <span>Allow the client to switch on policy approvals</span>
            </label>
            <div className="st-fields">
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
            <h3 className="m-label">Diagnostic baseline (Reports › Before and after)</h3>
            <div className="st-fields">
              <Label label="Measured from">
                <Input name="measuredFrom" type="date" defaultValue={rules.baseline.measuredFrom ?? ''} />
              </Label>
              <Label label="Measured to">
                <Input name="measuredTo" type="date" defaultValue={rules.baseline.measuredTo ?? ''} />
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
        </Stack>
      </Card>
      <Card as="section" aria-label="AI budget">
        <Stack gap={12}>
          <CardHeader
            title="AI budget"
            titleAs="h2"
            subtitle={
              ai.holdLiftedUntil && new Date(ai.holdLiftedUntil) > new Date()
                ? `The budget hold is lifted until ${ai.holdLiftedUntil.slice(0, 16).replace('T', ' ')} UTC.`
                : 'At 150 % of the budget the AI stops for this company until you lift the hold (06 §12).'
            }
          />
          <OpsForm action={setAiBudgetAction} hidden={hidden} submit="Save budget" inline>
            <Label label="Monthly budget (USD)">
              <Input
                name="monthlyBudgetUsd"
                type="number"
                min={1}
                defaultValue={ai.monthlyBudgetUsd ?? ''}
                placeholder="default"
              />
            </Label>
          </OpsForm>
          <OpsForm
            action={setAiBudgetAction}
            hidden={{ ...hidden, liftHold: 'true' }}
            submit="Lift the hold for 24 hours"
            inline
          />
        </Stack>
      </Card>
      <Card as="section" aria-label="Connections">
        <Stack gap={12}>
          <CardHeader
            title="Connections"
            titleAs="h2"
            subtitle="The client connects Microsoft 365 from Settings. Zoho Books and the WhatsApp Business number are set up here; credentials are stored encrypted and never shown again."
          />
          <DataTable
            caption="Connections"
            rows={connections}
            rowKey={(c) => c.id}
            empty="Nothing connected yet."
            columns={[
              { key: 'name', header: 'Connection', render: (c) => c.displayName },
              { key: 'kind', header: 'Kind', mono: true, render: (c) => c.kind },
              {
                key: 'status',
                header: 'Status',
                render: (c) => (
                  <Chip tone={c.status === 'connected' ? 'ok' : c.status === 'error' ? 'crit' : 'muted'} dot>
                    {c.status}
                    {c.lastError ? ` · ${c.lastError}` : ''}
                  </Chip>
                ),
              },
              {
                key: 'off',
                header: '',
                align: 'right',
                render: (c) =>
                  c.status === 'connected' ? (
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
                  ) : null,
              },
            ]}
          />
          <h3 className="m-label">Email forwarding (pilots)</h3>
          <p style={{ margin: 0, color: 'var(--text-2)', fontSize: 13.5 }}>
            Create the alias in Spacemail on pilot@usemarsa.com first. Only these senders may forward;
            anything else goes to Rejected.
          </p>
          <OpsForm
            action={saveForwardingAction}
            hidden={hidden}
            submit={forwarding ? 'Save forwarding' : 'Turn on forwarding'}
          >
            <div className="st-fields">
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
            </div>
          </OpsForm>
          <h3 className="m-label">Zoho Books</h3>
          <OpsForm
            action={saveConnectionAction}
            hidden={{ ...hidden, kind: 'zoho_books' }}
            submit="Connect Zoho Books"
          >
            <div className="st-fields">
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
            </div>
          </OpsForm>
          <h3 className="m-label">WhatsApp Business (Cloud API)</h3>
          <OpsForm
            action={saveConnectionAction}
            hidden={{ ...hidden, kind: 'whatsapp' }}
            submit="Connect WhatsApp"
          >
            <div className="st-fields">
              <Label label="Phone number id">
                <Input name="phoneNumberId" required />
              </Label>
              <Label label="Business number">
                <Input name="phoneNumber" required placeholder="+97140000000" />
              </Label>
              <Label label="Permanent access token">
                <Input name="accessToken" type="password" required autoComplete="off" />
              </Label>
            </div>
          </OpsForm>
        </Stack>
      </Card>
      <Card as="section" aria-label="Settings as stored">
        <CardHeader
          title="Settings as stored"
          titleAs="h2"
          subtitle="The company's full settings, with every default filled in."
        />
        <pre
          className="m-mono"
          tabIndex={0}
          aria-label="Settings JSON"
          style={{ fontSize: 12, maxHeight: 420, overflow: 'auto', margin: 0 }}
        >
          {JSON.stringify(rules, null, 2)}
        </pre>
      </Card>
      <Card>
        <CardHeader
          title="Users"
          subtitle="View as a user to see the app exactly as they do. Every view is logged."
        />
        <DataTable
          caption={`Users of ${tenant.name}`}
          rows={users}
          rowKey={(u) => u.id}
          columns={[
            { key: 'name', header: 'Name', render: (u) => u.name },
            { key: 'email', header: 'Email', mono: true, render: (u) => u.email },
            { key: 'role', header: 'Role', render: (u) => ROLE_LABELS[u.role] },
            {
              key: 'status',
              header: 'Status',
              render: (u) =>
                u.isActive && !u.hasPassword ? (
                  <Chip tone="warn" dot>
                    Invited
                  </Chip>
                ) : u.isActive ? (
                  <Chip tone="ok" dot>
                    Active
                  </Chip>
                ) : (
                  <Chip tone="muted">Deactivated</Chip>
                ),
            },
            {
              key: 'view',
              header: '',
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
                  <form action={startImpersonationAction}>
                    <input type="hidden" name="userId" value={u.id} />
                    <Button type="submit" size="sm">
                      View as {u.name.split(' ')[0]}
                    </Button>
                  </form>
                ) : null,
            },
          ]}
        />
        <h3 className="m-label" style={{ marginTop: 16 }}>
          Invite a user
        </h3>
        <OpsForm action={inviteTenantUserAction} hidden={hidden} submit="Send the invitation" inline>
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
      </Card>
    </>
  );
}
