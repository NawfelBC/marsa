import 'server-only';
import type { Department } from '@marsa/core/enums';
import { canEditSettings } from '@marsa/core/roles';
import { tenantsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { requireAppUser } from '@/lib/session';
import { numberOf } from './numbers';
import type { SectionState } from './section-state';

export { numberOf };

// One settings section saved as one audited change (02 §2.2): who may, the operator's confirmation when
// acting as a client user, field errors back at the field, and the person's own values kept on refusal.

export type Built =
  { patch: Record<string, unknown>; replace?: readonly string[] } | { fieldErrors: Record<string, string> };

export async function saveSection(
  formData: FormData,
  opts: {
    path: string;
    department: Department | 'all';
    denied: string;
    fields: readonly string[];
    /** The settings path the form's field names are relative to ("approvals."). */
    prefix: string;
    build: (values: Record<string, string>, ctx: { operator: boolean }) => Built;
    done: string;
  },
): Promise<SectionState> {
  const { user, scope } = await requireAppUser(opts.path);
  const operator = user.operator !== null;
  if (!operator && !canEditSettings(user, opts.department)) return { error: opts.denied };
  if (operator && formData.get('operatorConfirmed') !== 'true')
    return { error: `Confirm that you are changing this as ${user.name}.` };
  const submitted = Object.fromEntries(opts.fields.map((k) => [k, String(formData.get(k) ?? '')]));
  const built = opts.build(submitted, { operator });
  if ('fieldErrors' in built)
    return { error: 'Some values need a look.', fieldErrors: built.fieldErrors, submitted };
  const result = await tenantsRepo.updateSettings(scope, built.patch, built.replace ?? []);
  if (!result.ok) {
    return {
      error: 'Some values need a look.',
      fieldErrors: Object.fromEntries(
        result.errors.map((x) => [
          x.path.startsWith(opts.prefix) ? x.path.slice(opts.prefix.length) : x.path,
          x.message,
        ]),
      ),
      submitted,
    };
  }
  revalidatePath(opts.path);
  return { error: null, done: result.changes.length ? opts.done : 'Nothing changed.' };
}

/**
 * Reads numeric fields into `out` (amounts typed in major units become minor units); fields that are not
 * numbers come back as errors.
 */
export function readNumbers(
  values: Record<string, string>,
  fields: Record<string, 'number' | 'money'>,
): { numbers: Record<string, number>; errors: Record<string, string> } {
  const numbers: Record<string, number> = {};
  const errors: Record<string, string> = {};
  for (const [key, kind] of Object.entries(fields)) {
    const n = numberOf(values[key]);
    if (n === null) errors[key] = 'Enter a number';
    else numbers[key] = kind === 'money' ? Math.round(n * 100) : n;
  }
  return { numbers, errors };
}
