import { describe, expect, it } from 'vitest';
import { headerDate, planExport, type ExportFile } from './export-prepare';

// B230: a readpst `-e` folder made ready for "Import past emails": only mail from Inbox and Sent Items (or
// folders the operator names), only the last N days, nothing the importer would refuse, in zips under the
// 100 MB upload limit.

const MB = 1024 * 1024;
const at = (iso: string) => new Date(`${iso}T08:00:00Z`);
const file = (path: string, date: string | null, size = 20_000): ExportFile => ({
  path,
  size,
  date: date ? at(date) : null,
});
const opts = { days: 90, until: null, include: [], maxMessageBytes: 30 * MB, partBytes: 95 * MB };

describe('headerDate', () => {
  it.each([
    ['Date: Wed, 9 Apr 2014 11:38:31 -0500\r\nSubject: x\r\n\r\nbody', '2014-04-09T16:38:31.000Z'],
    ['Subject: x\nDate: Wed,  9 Apr 2014 12:38:32 -0400 (EDT)\n\nbody', '2014-04-09T16:38:32.000Z'],
    ['Subject: x\nDate:\n Mon, 12 Oct 2026 08:00:00 +0400\n\nbody', '2026-10-12T04:00:00.000Z'],
  ])('reads the Date header: %#', (head, iso) => {
    expect(headerDate(head)?.toISOString()).toBe(iso);
  });

  it.each([
    'Subject: no date\n\nDate: Mon, 12 Oct 2026 08:00:00 +0400 (in the body, not a header)',
    'Date: sometime last week\n\nbody',
    '',
  ])('no usable Date header: null (%#)', (head) => {
    expect(headerDate(head)).toBeNull();
  });
});

describe('planExport', () => {
  it('keeps Inbox and Sent Items mail of the last 90 days before the newest email', () => {
    const plan = planExport(
      [
        file('Outlook Data File/Inbox/1.eml', '2026-10-20'),
        file('Outlook Data File/Inbox/Quotes/2.eml', '2026-09-01'),
        file('Outlook Data File/Sent Items/1.eml', '2026-10-21'),
        file('Outlook Data File/Inbox/3.eml', '2026-06-01'),
      ],
      opts,
    );
    expect(plan.window).toEqual({ from: '2026-07-24', to: '2026-10-21' });
    expect(plan.kept.map((f) => f.path)).toEqual([
      'Outlook Data File/Inbox/Quotes/2.eml',
      'Outlook Data File/Inbox/1.eml',
      'Outlook Data File/Sent Items/1.eml',
    ]);
    expect(plan.byFolder).toEqual({ inbox: 2, sent: 1, other: 0 });
    expect(plan.byMonth).toEqual({ '2026-09': 1, '2026-10': 2 });
    expect(plan.skipped).toEqual([{ reason: 'Older than 2026-07-24', count: 1 }]);
  });

  it('an explicit end date and length set the window', () => {
    const plan = planExport([file('x/Inbox/1.eml', '2026-10-20'), file('x/Inbox/2.eml', '2026-09-25')], {
      ...opts,
      days: 30,
      until: at('2026-10-01'),
    });
    // 30 days, both ends counted.
    expect(plan.window).toEqual({ from: '2026-09-02', to: '2026-10-01' });
    expect(plan.kept.map((f) => f.path)).toEqual(['x/Inbox/2.eml']);
    expect(plan.skipped).toEqual([{ reason: 'Newer than 2026-10-01', count: 1 }]);
  });

  it('leaves out drafts, deleted mail, calendars, contacts and undated items, and says why', () => {
    const plan = planExport(
      [
        file('x/Inbox/1.eml', '2026-10-20'),
        file('x/Drafts/1.eml', '2026-10-20'),
        file('x/Deleted Items/1.eml', '2026-10-20'),
        file('x/Junk E-mail/1.eml', '2026-10-20'),
        file('x/Calendar/1.ics', null),
        file('x/Contacts/1.vcf', null),
        file('x/Contacts/2.vcf', null),
        file('x/16.eml', null),
        file('x/Inbox/notes.txt', null),
      ],
      opts,
    );
    expect(plan.kept.map((f) => f.path)).toEqual(['x/Inbox/1.eml']);
    expect(plan.skipped).toEqual([
      { reason: 'A contact (.vcf)', count: 2 },
      { reason: 'A calendar item (.ics)', count: 1 },
      { reason: 'Folder "Deleted Items" (not Inbox or Sent Items)', count: 1 },
      { reason: 'Folder "Drafts" (never sent)', count: 1 },
      { reason: 'Folder "Junk E-mail" (not Inbox or Sent Items)', count: 1 },
      { reason: 'Folder "x" (not Inbox or Sent Items)', count: 1 },
      { reason: 'Not an email (.txt)', count: 1 },
    ]);
  });

  it('a folder the operator names is kept, its direction left to the sender', () => {
    const plan = planExport(
      [file('x/Royal Quotes/1.eml', '2026-10-20'), file('x/Drafts/1.eml', '2026-10-20')],
      { ...opts, include: ['royal quotes', 'Drafts'] },
    );
    expect(plan.kept.map((f) => f.path)).toEqual(['x/Royal Quotes/1.eml']);
    expect(plan.byFolder).toEqual({ inbox: 0, sent: 0, other: 1 });
  });

  it('drafts and the outbox are never kept, even when named: a draft quote was never sent', () => {
    const plan = planExport([file('x/Outbox/1.eml', '2026-10-20'), file('x/Drafts/2.eml', '2026-10-20')], {
      ...opts,
      include: ['Drafts', 'outbox'],
    });
    expect(plan.kept).toEqual([]);
    expect(plan.skipped).toEqual([
      { reason: 'Folder "Drafts" (never sent)', count: 1 },
      { reason: 'Folder "Outbox" (never sent)', count: 1 },
    ]);
  });

  it('an Arabic Outlook’s folders are Inbox and Sent Items too', () => {
    const plan = planExport(
      [file('x/البريد الوارد/1.eml', '2026-10-20'), file('x/العناصر المرسلة/1.eml', '2026-10-20')],
      opts,
    );
    expect(plan.byFolder).toEqual({ inbox: 1, sent: 1, other: 0 });
  });

  it('an email over 30 MB is left out (the import would skip it anyway)', () => {
    const plan = planExport(
      [file('x/Inbox/1.eml', '2026-10-20', 31 * MB), file('x/Inbox/2.eml', '2026-10-20')],
      opts,
    );
    expect(plan.kept.map((f) => f.path)).toEqual(['x/Inbox/2.eml']);
    expect(plan.skipped).toEqual([{ reason: 'Over 30 MB', count: 1 }]);
  });

  it('splits into parts under the limit, oldest first, so each part holds its weeks of both folders', () => {
    const files = Array.from({ length: 10 }, (_, i) =>
      file(
        `x/${i % 2 ? 'Sent Items' : 'Inbox'}/${i}.eml`,
        `2026-10-${String(10 + i).padStart(2, '0')}`,
        20 * MB,
      ),
    );
    const plan = planExport(files, opts);
    expect(plan.parts.map((p) => p.length)).toEqual([4, 4, 2]);
    expect(plan.parts.every((p) => p.reduce((n, f) => n + f.size, 0) < 95 * MB)).toBe(true);
    expect(plan.parts[0]!.map((f) => f.path)).toEqual([
      'x/Inbox/0.eml',
      'x/Sent Items/1.eml',
      'x/Inbox/2.eml',
      'x/Sent Items/3.eml',
    ]);
  });

  it('nothing left: no window, no parts', () => {
    const plan = planExport([file('x/Calendar/1.ics', null)], opts);
    expect(plan).toMatchObject({ window: null, kept: [], parts: [] });
  });
});
