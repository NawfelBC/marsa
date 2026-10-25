import { clockTime } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';

// The WhatsApp simulator's conversation (09 §3.8, Owner brief mockup): the briefs as template cards with
// their two buttons, and the messages either way, in time order under day chips.

export interface SimBrief {
  id: string;
  sentAt: Date;
  text: string;
  flaggedMinor: number;
}

export interface SimLine {
  id: string;
  direction: 'inbound' | 'outbound';
  externalId: string;
  text: string;
  at: Date;
}

export interface BriefCard {
  greeting: string;
  period: string;
  figures: Array<{ text: string; warn: boolean }>;
  decisionsTitle: string | null;
  decisions: string[];
  quiet: string | null;
}

export type SimItem =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'brief'; key: string; time: string; card: BriefCard }
  | { kind: 'message'; key: string; time: string; mine: boolean; text: string };

/** The brief's rendered text back into its parts (renderBrief's fixed lines, D25). */
export function briefCard(text: string, flaggedMinor: number): BriefCard {
  const lines = text.split('\n');
  const decisionsAt = lines.indexOf('Needs a decision today');
  const quietLine = lines.find((l) => l === 'Nothing needs your decision today.') ?? null;
  const figuresEnd = decisionsAt >= 0 ? decisionsAt : quietLine ? lines.indexOf(quietLine) : lines.length;
  return {
    greeting: lines[0] ?? '',
    period: lines[1] ?? '',
    figures: lines.slice(2, figuresEnd).map((l) => ({
      text: l,
      warn: flaggedMinor > 0 && l.includes(' flagged on '),
    })),
    decisionsTitle: decisionsAt >= 0 ? lines[decisionsAt]! : null,
    decisions: decisionsAt >= 0 ? lines.slice(decisionsAt + 1) : [],
    quiet: quietLine,
  };
}

const dayLabel = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone }).format(at);

/**
 * Briefs and messages in time order, a day chip before each new day. The simulator's own copy of a brief
 * (`sim:brief:…`) is shown once, as the brief card.
 */
export function conversation(briefs: SimBrief[], lines: SimLine[], timeZone: string): SimItem[] {
  const entries = [
    ...briefs.map((b) => ({ at: b.sentAt, item: { kind: 'brief' as const, b } })),
    ...lines
      .filter((l) => !(l.direction === 'outbound' && l.externalId.startsWith('sim:brief:')))
      .map((l) => ({ at: l.at, item: { kind: 'message' as const, l } })),
  ].sort((x, y) => x.at.getTime() - y.at.getTime());
  const items: SimItem[] = [];
  let day = '';
  for (const { at, item } of entries) {
    const d = localDateString(at, timeZone);
    if (d !== day) {
      day = d;
      items.push({ kind: 'day', key: `day:${d}`, label: dayLabel(at, timeZone) });
    }
    const time = clockTime(at, timeZone);
    items.push(
      item.kind === 'brief'
        ? {
            kind: 'brief',
            key: `brief:${item.b.id}`,
            time,
            card: briefCard(item.b.text, item.b.flaggedMinor),
          }
        : {
            kind: 'message',
            key: `msg:${item.l.id}`,
            time,
            mine: item.l.direction === 'inbound',
            text: item.l.text,
          },
    );
  }
  return items;
}
