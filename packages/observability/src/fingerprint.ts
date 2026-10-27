import { createHash } from 'node:crypto';

// Error grouping for /ops/errors (07 §4.5): the same bug gives the same fingerprint whatever ids, numbers
// or quoted values its message carries, and wherever the dependency code it went through lives.

/** The message with the parts that vary between occurrences replaced. */
export function normaliseErrorMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g, '<ulid>')
    .replace(/\bMR-[0-9A-Z]{4}-[0-9A-Z]{4}\b/g, '<ref>')
    .replace(/(["'`])(?:(?!\1).){0,200}\1/g, '<str>')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '<email>')
    .replace(/\d+(?:[.,:]\d+)*/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/**
 * The first in-app frames of a stack ("function (file)"), without line numbers, dependencies or Node
 * internals, so a rebuild or an unrelated edit higher in the file keeps the group.
 */
export function inAppFrames(stack: string | undefined, count = 3): string[] {
  if (!stack) return [];
  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    const match = /^\s*at (?:(.+?) \()?(.+?)(?::\d+)?(?::\d+)?\)?$/.exec(line);
    if (!match) continue;
    const file = match[2]!;
    // Next's build output (content-hashed chunks, minified names) changes with every deploy: grouping on
    // it would split one bug into a new group per release.
    if (/node_modules|node:|internal\/|<anonymous>|\/\.next\//.test(file)) continue;
    const name = (match[1] ?? '<anonymous>').replace(/^async /, '');
    const shortFile = file.replace(/^.*?(?=(?:apps|packages)\/)/, '').replace(/^file:\/\//, '');
    frames.push(`${name} (${shortFile})`);
    if (frames.length === count) break;
  }
  return frames;
}

export interface FingerprintInput {
  type: string;
  message: string;
  stack?: string;
}

/** sha256 of (type, normalised message, top 3 in-app frames), 16 hex characters. */
export function errorFingerprint(input: FingerprintInput): string {
  const parts = [input.type, normaliseErrorMessage(input.message), ...inAppFrames(input.stack)];
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
}

/**
 * Type, message and stack of anything thrown. Causes are folded in: a wrapper such as Drizzle's
 * "Failed query" says nothing about why (a timeout, a refused password), and the cause does.
 */
export function describeError(err: unknown): { type: string; message: string; stack?: string } {
  if (err instanceof Error) {
    let message = err.message;
    let stack = err.stack;
    let cause: unknown = err.cause;
    for (let depth = 0; cause instanceof Error && depth < 3; depth++, cause = cause.cause) {
      message += `: ${cause.message}`;
      if (cause.stack) stack = stack ? `${stack}\ncaused by: ${cause.stack}` : cause.stack;
    }
    return { type: err.name || err.constructor.name, message, stack };
  }
  return { type: typeof err, message: typeof err === 'string' ? err : (JSON.stringify(err) ?? String(err)) };
}
