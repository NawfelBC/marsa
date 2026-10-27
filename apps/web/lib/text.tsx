import type { ReactNode } from 'react';

const HYPHENATED = /(\p{L}+(?:-\p{L}+)+)/u;

/**
 * For display only: each hyphenated word ("all-in", "door-to-door") is kept on one line, so a narrow
 * column never leaves "all-" at the end of a line and a lone "in" below it (B144). The text itself is
 * unchanged (copying it gives plain hyphens).
 */
export function keepHyphenatedWords(text: string): ReactNode[] {
  return text
    .split(HYPHENATED)
    .map((part, i) =>
      i % 2 === 1 ? (
        <span key={i} className="m-nowrap">
          {part}
        </span>
      ) : (
        part
      ),
    )
    .filter((part) => part !== '');
}
