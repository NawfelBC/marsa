'use server';

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backToGrowth, showFullPackage } from '@marsa/crew';
import { asOperator, forTenant, opsRepo, systemContext, tenantsRepo } from '@marsa/db';
import { AL_FAJR_TENDER } from '@marsa/fixtures';
import { currentTraceId } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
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

/** The committed tender file, found from the working directory upwards (as recordings are). */
function tenderFile(): { filename: string; bytes: Uint8Array } | null {
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      const path = join(dir, 'packages', 'fixtures', 'committed', 'tenders', AL_FAJR_TENDER.filename);
      return existsSync(path)
        ? { filename: AL_FAJR_TENDER.filename, bytes: new Uint8Array(readFileSync(path)) }
        : null;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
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
