'use server';

import { findRecordingsDir, goldenRoot, goldenSuites } from '@marsa/ai';
import { PACKAGES, CREW_ROLE_KEYS, isRoleInPackage } from '@marsa/core/crew';
import { CREW_PROMPTS, canSwitchMode } from '@marsa/core/crew-modes';
import { CLIENT_ROLES, CREW_MODES } from '@marsa/core/enums';
import { debugLoggingActive, POLICY_KEYS } from '@marsa/core/rules';
import { normalizeDomain } from '@marsa/core/forwarding';
import { isFreeMailDomain } from '@marsa/core/inbound';
import {
  asOperator,
  asSystem,
  authRepo,
  forTenant,
  forwardingRepo,
  opsRepo,
  rateMemoryRepo,
  systemContext,
  tenantAdminRepo,
  tenantsRepo,
  usersRepo,
  verifyPassword,
  writeAudit,
} from '@marsa/db';
import { encryptCredentials } from '@marsa/integrations';
import { currentTraceId, runWithContext } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { sendInviteEmail } from '@/lib/invite-email';
import { appUrl } from '@/lib/notify';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { clock, db, env, logger } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import { shadowRunActive, shadowRunBlock } from '../_lib/shadow-run';

// Setting a client up and running it from the operator console (02 §2.17, 01 §6.6). Operators only; every
// change is audited (tenantAdminRepo, updateSettings, setCrewMode); credentials are encrypted here and
// never shown again.

export interface OpsFormState {
  error: string | null;
  done?: string;
  /** A sign-in link the operator hands over themselves (shown once, never stored in the page). */
  link?: string;
}

async function operatorFor(tenantId: unknown) {
  const operator = await requireOperator();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const id = z.uuid().safeParse(tenantId);
  const tenant = id.success ? await opsRepo.getTenantForOps(op, id.data) : null;
  if (!tenant) return null;
  // Acting as the operator: settings only operators may change are accepted, and audits name them.
  const scope = forTenant(db(), {
    tenantId: tenant.id,
    traceId: currentTraceId(),
    actor: { type: 'operator', userId: operator.id, role: 'operator' },
  });
  return { operator, op, tenant, scope };
}

const NewTenant = z.object({
  name: z.string().trim().min(2, 'Give the company name.').max(160),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'Lowercase letters, digits and hyphens.'),
  refPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,5}$/, 'Two to five letters, like KCS.'),
  package: z.enum(PACKAGES),
  timezone: z.string().trim().min(3).max(60),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'A currency code like AED.')
    // B221: money settings (exchange-rate base, approval limits, VAT, brief amounts) assume AED. A company in
    // another currency would get AED defaults with its own currency's label until that is built.
    .refine((c) => c === 'AED', 'Marsa runs companies in AED for now (other currencies: B221).'),
  ownerName: z.string().trim().min(2, 'Give the owner’s name.').max(120),
  ownerEmail: z.string().trim().email('Give the owner’s email.'),
});

/** "New tenant": the company, its package crew in draft-only, and an invite to its owner. */
export const createTenantAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const parsed = NewTenant.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
    if (!Intl.supportedValuesOf('timeZone').includes(parsed.data.timezone))
      return { error: 'Pick a real time zone.' };
    const created = await tenantAdminRepo.createTenant(op, parsed.data);
    if (!created.ok) return { error: 'That short name is taken.' };
    const scope = forTenant(db(), systemContext(created.tenantId, currentTraceId()));
    const invited = await usersRepo.inviteUser(
      scope,
      { name: parsed.data.ownerName, email: parsed.data.ownerEmail, role: 'owner', department: null },
      clock.now(),
    );
    if (!invited.ok)
      return {
        error:
          'The company was created, but that owner email is already a Marsa user. Open it from Tenants and use “Invite a user” with another email.',
      };
    // The company and its owner exist now: a mail server that fails must not show an error page, or the
    // form sent again says "short name taken" and invites a second company under another name.
    const emailed = await sendInviteEmail({
      userId: invited.userId,
      tenantId: created.tenantId,
      name: parsed.data.ownerName,
      inviterName: operator.name,
      tenantName: parsed.data.name,
      rawToken: invited.rawToken,
    }).then(
      () => true,
      (err: unknown) => {
        logger().error({ event: 'ops.invite_email_failed', tenantId: created.tenantId, err });
        return false;
      },
    );
    if (!emailed)
      return {
        error:
          'The company was created, but the invite email could not be sent. Open it from Tenants and use “Get invite link” for the owner.',
      };
    redirect(`/ops/tenants/${created.tenantId}`);
  },
);

export const setPackageAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    const pkg = z.enum(PACKAGES).safeParse(formData.get('package'));
    if (!ctx || !pkg.success) return { error: 'Pick a package.' };
    await tenantAdminRepo.setPackage(ctx.op, ctx.tenant.id, pkg.data);
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: `Package: ${pkg.data}.` };
  },
);

export const setCrewModeOpsAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    const role = z.enum(CREW_ROLE_KEYS).safeParse(formData.get('roleKey'));
    const mode = z.enum(CREW_MODES).safeParse(formData.get('mode'));
    if (!ctx || !role.success || !mode.success) return { error: 'Pick a mode.' };
    // The same rule as the crew page (D9): Active only once the company's golden test passed in 30 days.
    const from = await tenantsRepo.crewMode(ctx.scope, role.data);
    if (from === null) return { error: 'This crew member is not hired: change the package first.' };
    const now = clock.now();
    const decision = canSwitchMode({
      from,
      to: mode.data,
      actor: 'operator',
      isDemo: ctx.tenant.isDemo,
      goldenPassed:
        mode.data === 'normal' && !ctx.tenant.isDemo
          ? await tenantsRepo.goldenTestPassed(ctx.scope, {
              suites: CREW_PROMPTS[role.data],
              since: new Date(now.getTime() - 30 * 86_400_000),
            })
          : false,
    });
    if (!decision.ok) return { error: decision.reason };
    const before = await tenantsRepo.setCrewMode(ctx.scope, {
      roleKey: role.data,
      mode: mode.data,
      summary: `${ctx.operator.name} (operator) set ${role.data} to ${mode.data}`,
      now: clock.now(),
    });
    if (before === null) return { error: 'This crew member is not hired: change the package first.' };
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: 'Mode saved.' };
  },
);

const optionalNumber = (v: FormDataEntryValue | null) => (v === null || v === '' ? undefined : Number(v));
const baselineValue = (v: FormDataEntryValue | null): number | 'not_measured' | 'spot_checks' | undefined => {
  if (v === null || v === '') return undefined;
  // The form shows "Not measured" / "Spot checks"; the stored values are the snake_case words.
  const word = String(v).trim().toLowerCase().replace(/\s+/g, '_');
  if (word === 'not_measured' || word === 'spot_checks') return word;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

/** The operator-only settings (02 §2.2, §2.11): kill switch, policies, support number, retention, baseline. */
export const saveOperatorSettingsAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    const minutes = baselineValue(formData.get('medianFirstReplyMinutes'));
    const metrics = Object.fromEntries(
      Object.entries({
        medianFirstReplySeconds: typeof minutes === 'number' ? Math.round(minutes * 60) : minutes,
        answeredSameDayPercent: baselineValue(formData.get('answeredSameDayPercent')),
        followedUpPercent: baselineValue(formData.get('followedUpPercent')),
        documentErrorsCaught: baselineValue(formData.get('documentErrorsCaught')),
        invoicesCheckedPercent: baselineValue(formData.get('invoicesCheckedPercent')),
      }).filter(([, v]) => v !== undefined),
    );
    const support = String(formData.get('whatsappSupportNumber') ?? '').trim();
    // Debug logs run for a day from when they were switched on; saving again keeps that end.
    const current = await tenantsRepo.getRules(ctx.scope);
    const debug = formData.get('debugLogging') === 'on';
    const debugUntil = !debug
      ? null
      : debugLoggingActive(current, clock.now())
        ? current.operator.debugLoggingUntil
        : new Date(clock.now().getTime() + 24 * 3_600_000).toISOString();
    const patch = {
      operator: {
        outboundKillSwitch: formData.get('outboundKillSwitch') === 'on',
        debugLogging: debug,
        debugLoggingUntil: debugUntil,
        qualityReviewDay: String(formData.get('qualityReviewDay') ?? 'mon'),
        ...(support ? { whatsappSupportNumber: support } : {}),
      },
      // Withdrawing the permission switches every policy off with it (they cannot stay on without it).
      approvals: {
        policies:
          formData.get('allowPolicyApprovals') === 'on'
            ? { allowPolicyApprovals: true }
            : Object.fromEntries([['allowPolicyApprovals', false], ...POLICY_KEYS.map((k) => [k, false])]),
      },
      dataRetention: {
        ...(optionalNumber(formData.get('aiCallInputsDays'))
          ? { aiCallInputsDays: optionalNumber(formData.get('aiCallInputsDays')) }
          : {}),
        ...(optionalNumber(formData.get('rawEmailDays'))
          ? { rawEmailDays: optionalNumber(formData.get('rawEmailDays')) }
          : {}),
      },
      baseline: {
        ...(formData.get('measuredFrom') ? { measuredFrom: String(formData.get('measuredFrom')) } : {}),
        ...(formData.get('measuredTo') ? { measuredTo: String(formData.get('measuredTo')) } : {}),
        metrics,
      },
    };
    const saved = await tenantsRepo.updateSettings(ctx.scope, patch, ['baseline.metrics']);
    if (!saved.ok) return { error: saved.errors.map((e) => `${e.path}: ${e.message}`).join('; ') };
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'operator.settings_saved',
      summary: `${ctx.operator.name} saved the operator settings${patch.operator.outboundKillSwitch ? ' (outbound kill switch ON)' : ''}`,
      details: patch,
    });
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: 'Saved.' };
  },
);

/** The AI budget (06 §12) and "Lift the hold for 24 hours" when a tenant's AI stopped at 150 %. */
export const setAiBudgetAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    if (formData.get('liftHold') === 'true') {
      const until = new Date(clock.now().getTime() + 24 * 3_600_000).toISOString();
      await tenantAdminRepo.setAiBudget(ctx.op, ctx.tenant.id, { holdLiftedUntil: until });
      revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
      return { error: null, done: 'Hold lifted for 24 hours.' };
    }
    const raw = String(formData.get('monthlyBudgetUsd') ?? '').trim();
    const budget = raw === '' ? null : Number(raw);
    if (budget !== null && (!Number.isFinite(budget) || budget <= 0 || budget > 100_000))
      return { error: 'A monthly budget in USD, or empty for the default.' };
    await tenantAdminRepo.setAiBudget(ctx.op, ctx.tenant.id, { monthlyBudgetUsd: budget });
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: 'Budget saved.' };
  },
);

const Zoho = z.object({
  clientId: z.string().trim().min(5),
  clientSecret: z.string().trim().min(5),
  refreshToken: z.string().trim().min(5),
  organizationId: z.string().trim().regex(/^\d+$/, 'The organisation id is a number.'),
  apiDomain: z.enum(['com', 'eu', 'in', 'com.au', 'sa']),
});
const WhatsApp = z.object({
  phoneNumberId: z
    .string()
    .trim()
    .regex(/^\d{6,30}$/, 'The phone number id is a number from Meta.'),
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+\d{8,15}$/, 'The business number like +97140000000.'),
  accessToken: z.string().trim().min(20, 'Paste the permanent access token.'),
});

/** Credentials a client cannot enter alone (Zoho Books, WhatsApp Cloud), stored encrypted. */
export const saveConnectionAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    const kind = formData.get('kind');
    const values = Object.fromEntries(formData);
    if (kind === 'zoho_books') {
      const z1 = Zoho.safeParse(values);
      if (!z1.success) return { error: z1.error.issues[0]?.message ?? 'Fill every Zoho field.' };
      const { clientSecret, refreshToken, ...config } = z1.data;
      await tenantAdminRepo.saveConnection(ctx.op, ctx.tenant.id, {
        kind: 'zoho_books',
        displayName: 'Zoho Books',
        config: { organizationId: config.organizationId, apiDomain: config.apiDomain },
        credentialsEncrypted: encryptCredentials(env().ENCRYPTION_KEY, {
          clientId: config.clientId,
          clientSecret,
          refreshToken,
        }),
      });
    } else if (kind === 'whatsapp') {
      const w = WhatsApp.safeParse(values);
      if (!w.success) return { error: w.error.issues[0]?.message ?? 'Fill every WhatsApp field.' };
      const saved = await tenantAdminRepo.saveConnection(ctx.op, ctx.tenant.id, {
        kind: 'whatsapp',
        displayName: 'WhatsApp Business',
        config: { adapter: 'cloud', phoneNumberId: w.data.phoneNumberId, phoneNumber: w.data.phoneNumber },
        credentialsEncrypted: encryptCredentials(env().ENCRYPTION_KEY, { accessToken: w.data.accessToken }),
      });
      if (!saved.ok) return { error: 'This WhatsApp number is already connected to another company.' };
    } else return { error: 'Pick a connection.' };
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: 'Connected. The credentials are stored encrypted.' };
  },
);

const list = (v: FormDataEntryValue | null) =>
  String(v ?? '')
    .split(/[\s,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

const Forwarding = z.object({
  address: z
    .string()
    .trim()
    .toLowerCase()
    .email('The alias, like company@usemarsa.com.')
    .refine((a) => a.endsWith('@usemarsa.com'), 'The alias is on usemarsa.com (created in Spacemail first).'),
  allowedSenderDomains: z
    .array(
      z
        .string()
        .regex(/^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Domains like company.ae.')
        .refine(
          (d) => !isFreeMailDomain(normalizeDomain(d)),
          'A free-mail domain (gmail.com, outlook.com…) would let anyone forward. List those people by their address.',
        ),
    )
    .max(20),
  allowedSenderAddresses: z.array(z.email('Addresses like owner@gmail.com.')).max(50),
});

/** B102: the tenant's forwarding alias on the shared mailbox and who may forward to it. */
export const saveForwardingAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    const parsed = Forwarding.safeParse({
      address: formData.get('address'),
      allowedSenderDomains: list(formData.get('allowedSenderDomains')),
      allowedSenderAddresses: list(formData.get('allowedSenderAddresses')),
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
    // The shared mailbox is on every message's Delivered-To: as an alias it would catch everyone's mail.
    const shared = (env().FORWARDING_IMAP_USER ?? 'pilot@usemarsa.com').toLowerCase();
    if (parsed.data.address === shared || parsed.data.address === 'pilot@usemarsa.com')
      return {
        error: `${parsed.data.address} is the shared mailbox itself: give the client an alias of its own.`,
      };
    if (parsed.data.allowedSenderDomains.length + parsed.data.allowedSenderAddresses.length === 0)
      return { error: 'Add the client’s domain or at least one address: otherwise every email is refused.' };
    const saved = await forwardingRepo.saveForwarding(ctx.op, ctx.tenant.id, parsed.data);
    if (!saved.ok) return { error: 'This alias already belongs to another company.' };
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: `Forwarding to ${parsed.data.address} is on. Forward one email to test it.` };
  },
);

const CompanyDomains = z
  .array(
    z
      .string()
      .regex(/^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Domains like company.ae.')
      .refine(
        (d) => !isFreeMailDomain(normalizeDomain(d)),
        'A free-mail domain (gmail.com, outlook.com…) is nobody’s company: every sender there would count as theirs.',
      ),
  )
  .max(20, 'At most 20 domains.');

/**
 * B229: the company's own email domains, so an export without a Sent Items folder still tells what they
 * sent from what they received. Empty clears them.
 */
export const saveCompanyDomainsAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    const parsed = CompanyDomains.safeParse(list(formData.get('companyDomains')));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the domains.' };
    const saved = await rateMemoryRepo.setCompanyDomains(ctx.scope, parsed.data);
    await writeAudit(ctx.scope, {
      action: 'import.company_domains_saved',
      summary: saved.length
        ? `Company email domains for imports: ${saved.join(', ')}`
        : 'Company email domains for imports cleared',
      details: { domains: saved },
    });
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: saved.length ? `Saved: ${saved.join(', ')}.` : 'Cleared.' };
  },
);

export const disconnectAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    const id = z.uuid().safeParse(formData.get('connectionId'));
    if (!ctx || !id.success || !(await tenantAdminRepo.disconnect(ctx.op, ctx.tenant.id, id.data)))
      return { error: 'This connection no longer exists.' };
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: 'Disconnected.' };
  },
);

const Invite = z.object({
  name: z.string().trim().min(2, 'Give their name.').max(120),
  email: z.string().trim().email('Give a valid email.'),
  role: z.enum(CLIENT_ROLES),
});

/** Invites a user to the tenant (the first owner, or anyone the client asks for). */
export const inviteTenantUserAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    const parsed = Invite.safeParse(Object.fromEntries(formData));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
    const invited = await usersRepo.inviteUser(ctx.scope, { ...parsed.data, department: null }, clock.now());
    if (!invited.ok) return { error: 'That email is already a user.' };
    const emailed = await sendInviteEmail({
      userId: invited.userId,
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      inviterName: ctx.operator.name,
      tenantName: ctx.tenant.name,
      rawToken: invited.rawToken,
    }).then(
      () => true,
      (err: unknown) => {
        logger().error({ event: 'ops.invite_email_failed', tenantId: ctx.tenant.id, err });
        return false;
      },
    );
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    if (!emailed)
      return {
        error: `${parsed.data.name} was added, but the invite email could not be sent. Use “Get invite link” in the users table.`,
      };
    return { error: null, done: `Invited ${parsed.data.name}.` };
  },
);

/**
 * A fresh invite link for a user who has not chosen a password yet, for the operator to send by WhatsApp
 * when email does not reach them (or the server has no mailer, as on the demo environment). Earlier links
 * stop working; the reissue is audited.
 */
export const inviteLinkAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    const userId = z.uuid().safeParse(formData.get('userId'));
    if (!ctx || !userId.success) return { error: 'This user no longer exists.' };
    const issued = await usersRepo.reissueInvite(ctx.scope, userId.data, clock.now());
    if (!issued) return { error: 'They already have a password: they can use “Forgot password”.' };
    return {
      error: null,
      done: 'Valid for 7 days. Earlier links no longer work.',
      link: appUrl(`/invite/${issued.rawToken}`),
    };
  },
);

/**
 * The company's golden test (D9): every golden suite of its hired crew, on the live model and recorded
 * under the company, so the Crew page's "Active" switch and the Setup checklist can see it. Costs money.
 */
export const runGoldenTestAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    if (ctx.tenant.isDemo) return { error: 'The demo company does not need a golden test.' };
    if (!env().GEMINI_API_KEY) return { error: 'A live run needs GEMINI_API_KEY on this server.' };
    const recordings = findRecordingsDir();
    const available = new Set(recordings ? goldenSuites(goldenRoot(recordings)) : []);
    const crew = await tenantsRepo.listCrew(ctx.scope);
    const suites = [
      ...new Set(
        crew
          .filter((c) => c.enabled && isRoleInPackage(c.roleKey, ctx.tenant.package))
          .flatMap((c) => CREW_PROMPTS[c.roleKey])
          .filter((suite) => available.has(suite)),
      ),
    ];
    if (suites.length === 0) return { error: 'No hired crew member has a golden set.' };
    // The queue takes the tenant from the context, never from the payload.
    await runWithContext({ tenantId: ctx.tenant.id }, () =>
      Promise.all(
        suites.map((suite) =>
          queue().send(
            'eval.run',
            { suite, provider: 'gemini' },
            { singletonKey: `eval:${ctx.tenant.id}:${suite}`, singletonSeconds: 60 },
          ),
        ),
      ),
    );
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'operator.eval_started',
      summary: `${ctx.operator.name} started the golden test of ${ctx.tenant.name} (${suites.length} suites, live)`,
      details: { suites, provider: 'gemini' },
    });
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return {
      error: null,
      done: `Started ${suites.length} suites on the live model. Results appear on Evals and on the client's Setup page.`,
    };
  },
);

/** M14: every past email of the tenant (or of one import) read again for rate memory; confirmed prices stay. */
export const reextractRatesAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    // Re-reading while a shadow run prices from rate memory would change it under the report.
    const shadow = await rateMemoryRepo.shadowRunState(ctx.scope);
    if (shadowRunActive(shadow, clock.now()))
      return { error: 'A shadow run is in progress: re-run the extraction once its report is ready.' };
    const importId = z.uuid().safeParse(formData.get('importId'));
    await runWithContext({ tenantId: ctx.tenant.id }, () =>
      queue().send('rates.reextract', { importId: importId.success ? importId.data : null }),
    );
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'operator.rates_reextract',
      summary: `${ctx.operator.name} re-ran the rate extraction of ${ctx.tenant.name}`,
      details: { importId: importId.success ? importId.data : null },
    });
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return { error: null, done: 'Reading the past emails again: the counts update as it goes.' };
  },
);

/** M14: the shadow-run report on the tenant's past emails, as a PDF to download here. Nothing is sent. */
export const shadowRunAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    // One run at a time, and none while prices are still being read (the page's buttons say the same).
    const [imports, shadow] = await Promise.all([
      rateMemoryRepo.listImports(ctx.scope, 10),
      rateMemoryRepo.shadowRunState(ctx.scope),
    ]);
    const blocked = shadowRunBlock({ imports, shadow }, clock.now());
    if (blocked) return { error: blocked };
    const importId = z.uuid().safeParse(formData.get('importId'));
    const jobId = await runWithContext({ tenantId: ctx.tenant.id }, () =>
      queue().send(
        'shadow.run',
        { importId: importId.success ? importId.data : null },
        { singletonKey: `shadow:${ctx.tenant.id}`, singletonSeconds: 60 },
      ),
    );
    // The 60-second throttle took a second click: the first one's run is the one under way.
    if (jobId === null) {
      revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
      return {
        error: null,
        done: 'A shadow run was started a moment ago: its report appears here when ready.',
      };
    }
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'operator.shadow_run',
      summary: `${ctx.operator.name} started a shadow run for ${ctx.tenant.name}`,
      details: { importId: importId.success ? importId.data : null },
    });
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    return {
      error: null,
      done: 'Shadow run started: the report appears here when it is ready (a few minutes).',
    };
  },
);

/**
 * "Delete company" (B225): schedules the deletion 7 days on; nothing is removed now. The operator types
 * the company's name and their own password. Its users are locked out and its crew held at once; the
 * nightly purge deletes it unless cancelled. The canonical demo company is refused (its reset re-seeds it).
 */
export const scheduleTenantDeletionAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx) return { error: 'This tenant no longer exists.' };
    const password = z.string().safeParse(formData.get('password'));
    const me = await authRepo.findUserById(asSystem(db(), currentTraceId()), ctx.operator.id);
    if (!password.success || !(await verifyPassword(me?.passwordHash ?? null, password.data)))
      return { error: 'Your password is not right.' };
    const confirmName = z.string().safeParse(formData.get('confirmName'));
    const scheduled = await tenantAdminRepo.scheduleTenantDeletion(ctx.op, ctx.tenant.id, {
      confirmName: confirmName.success ? confirmName.data : '',
    });
    if (!scheduled.ok)
      return {
        error:
          scheduled.reason === 'name_mismatch'
            ? `Type the company’s name exactly: ${ctx.tenant.name}`
            : scheduled.reason === 'canonical_demo'
              ? 'The demo company is reset, not deleted.'
              : scheduled.reason === 'already_scheduled'
                ? 'Its deletion is already scheduled.'
                : 'This tenant no longer exists.',
      };
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    revalidatePath('/ops/tenants');
    return { error: null, done: 'Deletion scheduled. Its users are locked out; cancel any time this week.' };
  },
);

/** "Cancel deletion": the company is back as it was; its users can sign in and its held jobs run. */
export const cancelTenantDeletionAction = tracedAction(
  async (_prev: OpsFormState, formData: FormData): Promise<OpsFormState> => {
    const ctx = await operatorFor(formData.get('tenantId'));
    if (!ctx || !(await tenantAdminRepo.cancelTenantDeletion(ctx.op, ctx.tenant.id)))
      return { error: 'This company is not scheduled for deletion.' };
    revalidatePath(`/ops/tenants/${ctx.tenant.id}`);
    revalidatePath('/ops/tenants');
    return { error: null, done: 'Deletion cancelled. Nothing was removed.' };
  },
);
