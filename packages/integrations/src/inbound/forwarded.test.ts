import { describe, expect, it } from 'vitest';
import { forwardExternalId, MSG_NOTE, NOT_UNWRAPPED_NOTE, parseForward, unwrapForwarded } from './forwarded';

// Real-looking forwards (B102), as raw MIME the shared mailbox would hold.

const CRLF = '\r\n';

export function rawEmail(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  date?: string;
  messageId?: string;
  extraHeaders?: string[];
  attachments?: Array<{ filename: string; contentType: string; content: string; base64?: boolean }>;
}): string {
  const head = [
    ...(input.extraHeaders ?? []),
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${input.subject}`,
    `Date: ${input.date ?? 'Tue, 27 Oct 2026 08:15:00 +0400'}`,
    `Message-ID: ${input.messageId ?? `<${Math.random().toString(36).slice(2)}@mail.example>`}`,
    'MIME-Version: 1.0',
  ];
  if (!input.attachments?.length) {
    return [
      ...head,
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      input.text,
    ].join(CRLF);
  }
  const b = 'BOUNDARY42';
  const parts = [
    `--${b}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    input.text,
    ...input.attachments.flatMap((a) => [
      `--${b}`,
      `Content-Type: ${a.contentType}; name="${a.filename}"`,
      `Content-Disposition: attachment; filename="${a.filename}"`,
      ...(a.base64 === false ? [] : ['Content-Transfer-Encoding: base64']),
      '',
      a.base64 === false ? a.content : Buffer.from(a.content).toString('base64'),
    ]),
    `--${b}--`,
  ];
  return [...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', ...parts].join(CRLF);
}

const enc = (s: string) => new TextEncoder().encode(s);
const internal = (a: string) => a.endsWith('@khaleejcargo.ae');

async function read(raw: string) {
  const parsed = await parseForward(enc(raw), { uidValidity: '7', uid: 12 });
  return { parsed, ...(await unwrapForwarded(parsed.outer, internal)) };
}

const OUTLOOK = rawEmail({
  from: 'Imran Qureshi <imran@khaleejcargo.ae>',
  to: 'Marsa <khaleej@usemarsa.com>',
  subject: 'FW: RFQ: 480 kg DXB to FRA',
  extraHeaders: [
    'Delivered-To: pilot@usemarsa.com',
    'Delivered-To: khaleej@usemarsa.com',
    'Authentication-Results: mx.spacemail.com;',
    '\tdkim=pass header.d=khaleejcargo.ae header.s=selector1;',
    '\tspf=pass smtp.mailfrom=imran@khaleejcargo.ae; dmarc=pass header.from=khaleejcargo.ae',
    'Authentication-Results: forged.example; dmarc=pass header.from=khaleejcargo.ae',
  ],
  text: [
    'Please price.',
    '',
    '________________________________',
    'From: Hassan Al Majid <hassan@almajidtrading.ae>',
    'Sent: Monday, October 26, 2026 9:41 AM',
    'To: Quotes <quotes@khaleejcargo.ae>',
    'Subject: RFQ: 480 kg DXB to FRA',
    '',
    'Dear team, kindly quote 480 kg Dubai to Frankfurt.',
  ].join(CRLF),
  attachments: [{ filename: 'packing-list.pdf', contentType: 'application/pdf', content: '%PDF-1.4 fake' }],
});

describe('reading a forwarded email (B102)', () => {
  it('envelope: every Delivered-To, the topmost Authentication-Results unfolded, the forwarder', async () => {
    const { parsed } = await read(OUTLOOK);
    expect(parsed.envelope.recipients['delivered-to']).toEqual([
      'pilot@usemarsa.com',
      'khaleej@usemarsa.com',
    ]);
    expect(parsed.envelope.recipients.to).toEqual(['khaleej@usemarsa.com']);
    // The forged header from another server below ours is not trusted.
    expect(parsed.envelope.authenticationResults).toHaveLength(1);
    expect(parsed.envelope.authenticationResults[0]).toMatch(/^mx\.spacemail\.com; dkim=pass .* dmarc=pass/);
    expect(parsed.envelope.forwarder).toEqual({ address: 'imran@khaleejcargo.ae', name: 'Imran Qureshi' });
  });

  it('Outlook inline: the original sender, subject and date; the staff member as forwardedBy; attachments kept', async () => {
    const { email, kind } = await read(OUTLOOK);
    expect(kind).toBe('inline');
    expect(email.from).toEqual({ address: 'hassan@almajidtrading.ae', name: 'Hassan Al Majid' });
    expect(email.subject).toBe('RFQ: 480 kg DXB to FRA');
    expect(email.receivedAt.toISOString()).toBe('2026-10-26T05:41:00.000Z');
    expect(email.forwardedBy).toEqual({ address: 'imran@khaleejcargo.ae', name: 'Imran Qureshi' });
    expect(email.bodyText).toBe('Please price.\n\nDear team, kindly quote 480 kg Dubai to Frankfurt.');
    expect(email.attachments.map((a) => a.filename)).toEqual(['packing-list.pdf']);
    expect(email.notes).toEqual([]);
  });

  it('the same original forwarded inline by two people is one email: one quote, not two (pilot readiness)', async () => {
    const second = OUTLOOK.replace('Imran Qureshi <imran@khaleejcargo.ae>', 'Sara <sara@khaleejcargo.ae>')
      .replace('Please price.', 'Can someone quote this? Nothing came back yet.')
      .replace(/Message-ID: <[^>]+>/, 'Message-ID: <other-forward@mail.example>');
    const a = await read(OUTLOOK);
    const b = await read(second);
    expect(b.email.forwardedBy?.address).toBe('sara@khaleejcargo.ae');
    // The forwards' own Message-IDs differ; the original they carry is the same email.
    expect(a.parsed.outer.internetMessageId).not.toBe(b.parsed.outer.internetMessageId);
    expect(a.email.internetMessageId).toBe(b.email.internetMessageId);
    expect(a.email.internetMessageId).toMatch(/^<fwd-[0-9a-f]{32}@forward\.marsa>$/);
    // The forward's own id stays known: a reply to the forward is threaded with it (past emails).
    expect(a.email.forwardMessageId).toBe(a.parsed.outer.internetMessageId);
    // Another original from the same customer is another email.
    const other = await read(OUTLOOK.replace('kindly quote 480 kg', 'kindly quote 520 kg'));
    expect(other.email.internetMessageId).not.toBe(a.email.internetMessageId);
  });

  it('forwarded as an attached .eml: the attached email is the original, its attachments are processed', async () => {
    const inner = rawEmail({
      from: 'MSC Documentation <docs@msc.com>',
      to: 'ops@khaleejcargo.ae',
      subject: 'Draft B/L MEDU7724519',
      date: 'Mon, 26 Oct 2026 11:00:00 +0400',
      messageId: '<bl-123@msc.com>',
      text: 'Please find the draft B/L attached.',
      attachments: [{ filename: 'MEDU7724519.pdf', contentType: 'application/pdf', content: '%PDF-1.4 bl' }],
    });
    const { email, kind } = await read(
      rawEmail({
        from: 'Sara <sara@khaleejcargo.ae>',
        to: 'khaleej@usemarsa.com',
        subject: 'Fwd: Draft B/L MEDU7724519',
        text: 'See attached',
        attachments: [
          { filename: 'Draft BL.eml', contentType: 'message/rfc822', content: inner, base64: false },
        ],
      }),
    );
    expect(kind).toBe('attachment');
    expect(email.from.address).toBe('docs@msc.com');
    expect(email.subject).toBe('Draft B/L MEDU7724519');
    expect(email.internetMessageId).toBe('<bl-123@msc.com>');
    expect(email.receivedAt.toISOString()).toBe('2026-10-26T07:00:00.000Z');
    expect(email.forwardedBy?.address).toBe('sara@khaleejcargo.ae');
    expect(email.bodyText).toBe('See attached\nPlease find the draft B/L attached.');
    // The .eml itself is not stored again as a file to unpack: its attachment is.
    expect(email.attachments.map((a) => a.filename)).toEqual(['MEDU7724519.pdf']);
  });

  it('an attached original cannot bring its own threading or Marsa headers (B121)', async () => {
    const inner = rawEmail({
      from: 'Someone <someone@outside.example>',
      to: 'ops@khaleejcargo.ae',
      subject: 'Re: your quote',
      extraHeaders: [
        'In-Reply-To: <q-existing@usemarsa.com>',
        'References: <q-existing@usemarsa.com>',
        'X-Marsa-Approval-Id: 00000000-0000-0000-0000-000000000001',
      ],
      text: 'Accepted.',
    });
    const { email, kind } = await read(
      rawEmail({
        from: 'Sara <sara@khaleejcargo.ae>',
        to: 'khaleej@usemarsa.com',
        subject: 'Fwd: Re: your quote',
        extraHeaders: ['References: <sara-thread@khaleejcargo.ae>'],
        text: 'See attached',
        attachments: [{ filename: 'orig.eml', contentType: 'message/rfc822', content: inner, base64: false }],
      }),
    );
    expect(kind).toBe('attachment');
    expect(email.headers['x-marsa-approval-id']).toBeUndefined();
    expect(email.headers['in-reply-to']).toBeUndefined();
    expect(email.headers.references).toBe('<sara-thread@khaleejcargo.ae>');
  });

  it('an Outlook .msg attachment is stored and marked for a person', async () => {
    const { email, kind } = await read(
      rawEmail({
        from: 'Sara <sara@khaleejcargo.ae>',
        to: 'khaleej@usemarsa.com',
        subject: 'FW: invoice',
        text: 'see attached',
        attachments: [{ filename: 'Invoice.msg', contentType: 'application/vnd.ms-outlook', content: 'OLE' }],
      }),
    );
    expect(kind).toBe('none');
    expect(email.from.address).toBe('sara@khaleejcargo.ae');
    expect(email.forwardedBy).toBeNull();
    expect(email.attachments.map((a) => a.filename)).toEqual(['Invoice.msg']);
    expect(email.notes).toEqual([NOT_UNWRAPPED_NOTE, MSG_NOTE]);
  });

  it("a staff member's reply with the alias in Cc is their email, not the customer's (pilot readiness)", async () => {
    const { email, kind } = await read(
      rawEmail({
        from: 'Imran <imran@khaleejcargo.ae>',
        to: 'Hassan <hassan@almajidtrading.ae>, khaleej@usemarsa.com',
        subject: 'RE: RFQ 480 kg DXB-FRA',
        text: [
          'Dear Hassan, our price is AED 5,000.',
          '',
          '________________________________',
          'From: Hassan Al Majid <hassan@almajidtrading.ae>',
          'Sent: Monday, October 26, 2026 9:41 AM',
          'Subject: RFQ 480 kg DXB-FRA',
          '',
          'Please quote 480 kg.',
        ].join(CRLF),
      }),
    );
    expect(kind).toBe('none');
    expect(email.from.address).toBe('imran@khaleejcargo.ae');
    expect(email.subject).toBe('RE: RFQ 480 kg DXB-FRA');
  });

  it('nothing to unwrap: kept as it is, staff member as sender, never dropped', async () => {
    const { email, kind } = await read(
      rawEmail({
        from: 'Imran <imran@khaleejcargo.ae>',
        to: 'khaleej@usemarsa.com',
        subject: 'Price 2x40HC JEA to HAM for Horizon',
        text: 'Customer asked by phone: 2x40HC Jebel Ali to Hamburg, ready 3 Nov.',
      }),
    );
    expect(kind).toBe('none');
    expect(email.from.address).toBe('imran@khaleejcargo.ae');
    expect(email.subject).toBe('Price 2x40HC JEA to HAM for Horizon');
    expect(email.bodyText).toContain('2x40HC');
    expect(email.notes).toEqual([]);
  });

  it('the external id survives a UIDVALIDITY change (Message-ID), falls back to the UID without one', () => {
    expect(forwardExternalId('<A@x>', '1', 5)).toBe(forwardExternalId('<a@x> ', '2', 9));
    expect(forwardExternalId(null, '7', 12)).toBe('fwd:uid:7:12');
  });
});
