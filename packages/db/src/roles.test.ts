import { describe, expect, it } from 'vitest';
import type { Database } from './client';
import { ensureAppRole } from './roles';

// A database whose role statement fails the way Drizzle reports it: the query text (with the password)
// in the message, the server's reason in the cause.
function failingDb(found: boolean, reason: string): Database {
  const execute = async (query: unknown) => {
    const text = JSON.stringify(query);
    if (text.includes('pg_roles')) return { rows: [{ found }] };
    throw new Error(`Failed query: ${text}`, { cause: new Error(reason) });
  };
  return { execute } as unknown as Database;
}

describe('the application role statement', () => {
  const password = 'Sup3rSecretPassw0rd1234';

  it.each([
    [true, 'update'],
    [false, 'create'],
  ])('never puts the password in its error (role exists: %s)', async (found, verb) => {
    const err = await ensureAppRole(failingDb(found, 'permission denied to alter role'), password).catch(
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toBe(`Could not ${verb} the marsa_app role: permission denied to alter role`);
    expect(err!.message).not.toContain(password);
  });

  it('masks the password even when the reason repeats it', async () => {
    const err = await ensureAppRole(failingDb(true, `bad value ${password}`), password).catch(
      (e: unknown) => e as Error,
    );
    expect(err!.message).not.toContain(password);
  });
});
