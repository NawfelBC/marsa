// Field-level comparison of two structured outputs (07 §4.3 replay): every leaf path with its value on
// each side and whether it changed. Arrays are compared by index.

export type DiffState = 'same' | 'changed' | 'added' | 'removed';

export interface DiffRow {
  path: string;
  before: string | undefined;
  after: string | undefined;
  state: DiffState;
}

function leaves(value: unknown, path: string, out: Map<string, string>): void {
  if (value !== null && typeof value === 'object') {
    const entries = Array.isArray(value)
      ? value.map((v, i) => [String(i), v] as const)
      : Object.entries(value);
    if (entries.length === 0) out.set(path || '(root)', Array.isArray(value) ? '[]' : '{}');
    for (const [key, child] of entries) leaves(child, path ? `${path}.${key}` : key, out);
    return;
  }
  out.set(path || '(root)', value === undefined ? 'undefined' : JSON.stringify(value));
}

export function fieldDiff(before: unknown, after: unknown): DiffRow[] {
  const a = new Map<string, string>();
  const b = new Map<string, string>();
  leaves(before, '', a);
  leaves(after, '', b);
  const paths = [...new Set([...a.keys(), ...b.keys()])];
  return paths.map((path) => {
    const x = a.get(path);
    const y = b.get(path);
    const state: DiffState =
      x === undefined ? 'added' : y === undefined ? 'removed' : x === y ? 'same' : 'changed';
    return { path, before: x, after: y, state };
  });
}
