'use server';

import { backToGrowth, showFullPackage } from '@marsa/crew';
import { anchorFromInstant, CANONICAL_ANCHOR, parseAnchor } from '@marsa/core/anchor';
import { asOperator, demoAdminRepo, forTenant, opsRepo, systemContext, tenantsRepo } from '@marsa/db';
import { AL_FAJR_TENDER, DEMO_TENANT } from '@marsa/fixtures';
import { currentTraceId, runWithContext } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
import { fixtureFile } from '@/lib/fixture-files';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { clock, db, env, logger, notifier, storage } from '@/lib/server';
import { requireOperator } from '@/lib/session';

// The demo controls (09 §3.6): "Show Full package" and "Back to Growth" on a demo tenant, for the
// operator only. The switch runs the Full crew's first work at once (the tender priced, the unbilled
// cost found), offline from recordings like the rest of the demo.

export interface DemoState {
  error: string | null;
  done?: string;
}

async function demoScope(tenantId: unknown) {
  const operator = await requireOperator();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const parsed = z.uuid().safeParse(tenantId);
  if (!parsed.success) return null;
  const tenant = (await opsRepo.listTenantsForOps(op)).find((t) => t.id === parsed.data && t.isDemo);
  return tenant ? forTenant(db(), systemContext(tenant.id, currentTraceId())) : null;
}

/** The committed tender file the Full switch prices. */
function tenderFile(): { filename: string; bytes: Uint8Array } | null {
  const bytes = fixtureFile(`tenders/${AL_FAJR_TENDER.filename}`);
  return bytes ? { filename: AL_FAJR_TENDER.filename, bytes } : null;
}

export const showFullPackageAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const scope = await demoScope(formData.get('tenantId'));
    if (!scope) return { error: 'The package switch works for demo tenants only.' };
    const [tenant, rules, now] = await Promise.all([
      tenantsRepo.getTenant(scope),
      tenantsRepo.getRules(scope),
      tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW),
    ]);
    const outcome = await showFullPackage(
      {
        scope,
        ai: aiRuntime(),
        notifier: notifier(),
        storage: storage(),
        rules,
        now,
        timeZone: tenant.timezone,
        log: logger(),
      },
      { tenderFile: tenderFile() },
    );
    revalidatePath('/ops/demo');
    if (outcome.kind === 'not_demo') return { error: 'The package switch works for demo tenants only.' };
    const tender =
      outcome.tender.kind === 'priced'
        ? `the tender priced (${outcome.tender.priced} of ${outcome.tender.lanes} lanes, ${outcome.tender.gaps} gaps)`
        : outcome.tender.kind === 'already'
          ? 'the tender already there'
          : 'no tender (Al Fajr is missing or the file could not be read)';
    return { error: null, done: `Full package on: ${tender}; ${outcome.unbilled} unbilled cost found.` };
  },
);

export const backToGrowthAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const scope = await demoScope(formData.get('tenantId'));
    if (!scope) return { error: 'The package switch works for demo tenants only.' };
    const now = await tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW);
    const outcome = await backToGrowth({ scope, now });
    revalidatePath('/ops/demo');
    return outcome
      ? {
          error: null,
          done: `Back to Growth: ${outcome.withdrawn} waiting ${outcome.withdrawn === 1 ? 'item' : 'items'} withdrawn.`,
        }
      : { error: 'The package switch works for demo tenants only.' };
  },
);

export interface ResetState extends DemoState {
  /** seed:verify after the reset (09 §3.1): the canonical values that differ, if any. */
  verify?: { ok: boolean; differences: string[]; dateDependent: number };
}

/** 2026-02-31 or 25:99 pass the format but name no moment. */
function realMoment(date: string, time: string): boolean {
  const [h, m] = time.split(':').map(Number);
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date && h! < 24 && m! < 60;
}

const ResetInput = z.object({
  when: z.enum(['today', 'now', 'canonical', 'custom']),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
});

/**
 * "Reset to canonical state" (09 §3.1): the demo tenant is wiped and re-seeded at the chosen anchor
 * (today as a working day by default), then its canonical values are checked. Operator only.
 */
export const resetDemoAction = tracedAction(
  async (_prev: ResetState, formData: FormData): Promise<ResetState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const parsed = ResetInput.safeParse({
      when: formData.get('when'),
      date: formData.get('date') || undefined,
      time: formData.get('time') || undefined,
    });
    if (!parsed.success) return { error: 'Choose when "today" is.' };
    const password = env().DEMO_PASSWORD;
    if (!password) return { error: 'DEMO_PASSWORD is not set on this server: the demo users need it.' };
    const tz = DEMO_TENANT.timezone;
    const { when, date, time } = parsed.data;
    if (when === 'custom' && (!date || !time)) return { error: 'Give the date and time "now" should be.' };
    if (when === 'custom' && !realMoment(date!, time!)) return { error: 'That date or time does not exist.' };
    const anchor =
      when === 'canonical'
        ? CANONICAL_ANCHOR
        : when === 'custom'
          ? parseAnchor(`${date}T${time}`, tz)
          : anchorFromInstant(clock.now(), tz, { workingDay: when === 'today' });
    const started = Date.now();
    await demoAdminRepo.resetDemo(op, { anchor, password, operatorEmail: env().DEMO_OPERATOR_EMAIL });
    const verified = await demoAdminRepo.verifyDemo(op).catch((error: unknown) => ({
      differences: [
        { item: error instanceof Error ? error.message : 'verify failed', expected: null, actual: null },
      ],
      dateDependent: [],
    }));
    revalidatePath('/ops/demo');
    return {
      error: null,
      done: `Reset to ${anchor.date} ${anchor.time} in ${Math.round((Date.now() - started) / 100) / 10} s.`,
      verify: {
        ok: verified.differences.length === 0,
        differences: verified.differences.slice(0, 8).map((d) => d.item),
        dateDependent: verified.dateDependent.length,
      },
    };
  },
);

/** "Make it today" (09 §3.2): the demo tenant's dates move to now, keeping what was injected. */
export const shiftDemoAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const tenantId = z.uuid().safeParse(formData.get('tenantId'));
    if (!tenantId.success) return { error: 'Choose a demo tenant.' };
    const moved = await demoAdminRepo.shiftDemoToToday(op, { tenantId: tenantId.data, realNow: clock.now() });
    if (!moved) return { error: 'Only a seeded demo tenant can be moved.' };
    revalidatePath('/ops/demo');
    const hours = Math.round(moved.deltaMs / 3_600_000);
    return {
      error: null,
      done:
        Math.abs(moved.deltaMs) < 60_000
          ? 'Already today.'
          : `Moved ${moved.deltaDays === 1 ? '1 day' : `${moved.deltaDays} days`} (${hours} h): today is ${moved.anchor.date} ${moved.anchor.time}.`,
    };
  },
);

/** Live or offline AI for the demo tenant (09 §3.5). AI_OFFLINE_MODE=true forces offline whatever this says. */
export const setAiModeAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const tenantId = z.uuid().safeParse(formData.get('tenantId'));
    const mode = z.enum(['live', 'offline']).safeParse(formData.get('mode'));
    if (!tenantId.success || !mode.success) return { error: 'Choose live or offline.' };
    if (mode.data === 'live' && !env().GEMINI_API_KEY)
      return { error: 'Live needs GEMINI_API_KEY on this server; the demo stays offline.' };
    if (!(await demoAdminRepo.setAiOffline(op, tenantId.data, mode.data === 'offline')))
      return { error: 'Only a demo tenant can be switched.' };
    revalidatePath('/ops', 'layout');
    return {
      error: null,
      done:
        mode.data === 'offline' ? 'Offline: recorded answers, no network needed.' : 'Live: real AI calls.',
    };
  },
);

const ControlInput = z.object({ tenantId: z.uuid() });

/** "Pause / resume crew" (09 §3.4): every job of the demo tenant waits while paused. */
export const setCrewPausedAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const input = ControlInput.safeParse({ tenantId: formData.get('tenantId') });
    const paused = formData.get('paused') === 'true';
    if (!input.success || !(await demoAdminRepo.setCrewPaused(op, input.data.tenantId, paused)))
      return { error: 'Only a demo tenant can be paused.' };
    revalidatePath('/ops/demo');
    return {
      error: null,
      done: paused ? 'Crew paused: new work waits until you resume.' : 'Crew resumed: waiting work runs now.',
    };
  },
);

/** "Clear demo outbox" (09 §3.4): the outbox starts empty from now; nothing is deleted. */
export const clearOutboxAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const input = ControlInput.safeParse({ tenantId: formData.get('tenantId') });
    if (!input.success || !(await demoAdminRepo.clearOutbox(op, input.data.tenantId)))
      return { error: 'Only a demo tenant’s outbox can be cleared.' };
    revalidatePath('/ops/demo');
    revalidatePath('/ops/demo/outbox');
    return { error: null, done: 'Outbox cleared.' };
  },
);

/** The scheduled scans "Advance time" runs at once (09 §3.4): follow-ups, chases and reminders appear. */
// The supplier follow-ups too (M15): advancing 4 working hours shows a silent supplier followed up.
const ADVANCE_JOBS = [
  'quotes.followup_scan',
  'requirements.scan',
  'ar.overdue_scan',
  'rates.deadline_check',
] as const;

/**
 * "Advance time" (09 §3.4): the demo clock jumps forward and the scans that would run in those hours
 * run now, on the new clock.
 */
export const advanceTimeAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const input = z
      .object({ tenantId: z.uuid(), hours: z.coerce.number().int().min(1).max(336) })
      .safeParse({ tenantId: formData.get('tenantId'), hours: formData.get('hours') });
    if (!input.success) return { error: 'Choose how far to go.' };
    const scope = await demoScope(input.data.tenantId);
    if (!scope) return { error: 'Only a demo tenant’s time can be advanced.' };
    const moved = await demoAdminRepo.advanceDemoClock(op, {
      tenantId: input.data.tenantId,
      hours: input.data.hours,
      realNow: clock.now(),
    });
    if (!moved) return { error: 'Only a demo tenant’s time can be advanced.' };
    await runWithContext({ tenantId: input.data.tenantId }, async () => {
      for (const name of ADVANCE_JOBS) await queue().send(name, { force: true }, { priority: 10 });
    });
    revalidatePath('/ops/demo');
    return {
      error: null,
      done: `Now ${moved.anchor.date} ${moved.anchor.time}: follow-ups, chases and reminders are being checked, and the supplier follow-ups.`,
    };
  },
);

/** Supplier replies in the demo (M15, B259): normal (1–3 minutes), fast (a quarter of that) or off. */
export const setReplyPaceAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const tenantId = z.uuid().safeParse(formData.get('tenantId'));
    const pace = z.enum(['normal', 'fast', 'off']).safeParse(formData.get('pace'));
    if (!tenantId.success || !pace.success) return { error: 'Choose a pace.' };
    if (!(await demoAdminRepo.setDemoReplyPace(op, tenantId.data, pace.data)))
      return { error: 'Only a demo tenant has simulated supplier replies.' };
    revalidatePath('/ops/demo');
    return {
      error: null,
      done:
        pace.data === 'off'
          ? 'Off: suppliers do not answer; add replies by hand.'
          : pace.data === 'fast'
            ? 'Fast: suppliers answer within about 40 seconds.'
            : 'Normal: suppliers answer over 1 to 3 minutes.',
    };
  },
);
