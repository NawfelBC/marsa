import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRecordingsDir } from './runtime';

describe('findRecordingsDir', () => {
  const root = join(import.meta.dirname, '..', '..', '..');
  it('finds the recordings from any directory inside the workspace', () => {
    expect(findRecordingsDir(join(root, 'apps', 'web'))).toBe(
      join(root, 'packages', 'fixtures', 'recordings'),
    );
    expect(findRecordingsDir(root)).toBe(join(root, 'packages', 'fixtures', 'recordings'));
  });

  it('gives up outside a workspace', () => expect(findRecordingsDir('/')).toBeUndefined());
});
