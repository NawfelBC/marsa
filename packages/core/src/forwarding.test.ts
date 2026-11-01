import { describe, expect, it } from 'vitest';
import {
  addressesIn,
  authVerdict,
  forwardedSenderNote,
  SPACEMAIL_AUTHSERV_ID,
  trustedAuthHeaders,
  parseAuthenticationResults,
  parseForwardDate,
  parseFromValue,
  routeForward,
  senderAllowed,
  stripForwardPrefixes,
  unwrapForwardChain,
  unwrapInlineForward,
} from './forwarding';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const aliases = new Map([
  ['khaleej@usemarsa.com', A],
  ['acme@usemarsa.com', B],
]);

describe('routing by recipient (B102)', () => {
  it.each([
    ['Delivered-To', { 'delivered-to': ['khaleej@usemarsa.com'] }, 'delivered-to'],
    ['X-Original-To', { 'x-original-to': ['<khaleej@usemarsa.com>'] }, 'x-original-to'],
    ['To', { to: ['Khaleej Marsa <KHALEEJ@usemarsa.com>, ops@khaleejcargo.ae'] }, 'to'],
    ['Cc', { to: ['imran@khaleejcargo.ae'], cc: ['khaleej@usemarsa.com'] }, 'cc'],
  ] as const)('%s names the alias → that tenant', (_label, headers, header) => {
    expect(routeForward(headers, aliases)).toEqual({
      kind: 'tenant',
      tenantId: A,
      alias: 'khaleej@usemarsa.com',
      header,
    });
  });

  it('the envelope wins the order: Delivered-To is reported even when To names the alias too', () => {
    const r = routeForward(
      { 'delivered-to': ['khaleej@usemarsa.com'], to: ['khaleej@usemarsa.com'] },
      aliases,
    );
    expect(r).toMatchObject({ kind: 'tenant', header: 'delivered-to' });
  });

  it('the shared mailbox itself, or no alias at all → none', () => {
    expect(routeForward({ 'delivered-to': ['pilot@usemarsa.com'], to: ['someone@x.ae'] }, aliases)).toEqual({
      kind: 'none',
    });
    expect(routeForward({}, aliases)).toEqual({ kind: 'none' });
  });

  it('two tenants anywhere → several, never guessed', () => {
    expect(
      routeForward({ 'delivered-to': ['khaleej@usemarsa.com'], cc: ['acme@usemarsa.com'] }, aliases),
    ).toEqual({ kind: 'several', tenantIds: [A, B].sort() });
    expect(routeForward({ to: ['khaleej@usemarsa.com, acme@usemarsa.com'] }, aliases).kind).toBe('several');
  });

  it('an alias that only looks like one (prefix, other domain) does not match', () => {
    expect(routeForward({ to: ['xkhaleej@usemarsa.com', 'khaleej@usemarsa.co'] }, aliases).kind).toBe('none');
  });

  it('addressesIn reads names, angle brackets and lists', () => {
    expect(addressesIn('"Qureshi, Imran" <Imran@KhaleejCargo.ae>, b@x.ae')).toEqual([
      'imran@khaleejcargo.ae',
      'b@x.ae',
    ]);
  });
});

describe('sender allowlist (B102)', () => {
  const list = {
    allowedSenderDomains: ['khaleejcargo.ae', '@Khaleej.com '],
    allowedSenderAddresses: ['owner@gmail.com'],
  };
  it.each([
    ['imran@khaleejcargo.ae', true],
    ['IMRAN@KHALEEJCARGO.AE', true],
    ['sara@khaleej.com', true],
    ['owner@gmail.com', true],
    ['someone@gmail.com', false],
    ['imran@sub.khaleejcargo.ae', false],
    ['imran@khaleejcargo.ae.evil.com', false],
    ['', false],
    [null, false],
  ])('%s → %s', (address, allowed) => expect(senderAllowed(address, list)).toBe(allowed));

  it('a free-mail domain in the domain list allows nobody: everyone in the world has an address there', () => {
    const wide = { allowedSenderDomains: ['gmail.com', 'hotmail.co.uk'], allowedSenderAddresses: [] };
    expect(senderAllowed('stranger@gmail.com', wide)).toBe(false);
    expect(senderAllowed('stranger@hotmail.co.uk', wide)).toBe(false);
  });
});

describe('Authentication-Results (B102)', () => {
  const gmailPass =
    'mx.spacemail.com; dkim=pass header.i=@gmail.com header.s=20230601 header.b=abc; spf=pass (mx.spacemail.com: domain of imran@gmail.com designates 1.2.3.4 as permitted sender) smtp.mailfrom=imran@gmail.com; dmarc=pass (p=NONE sp=QUARANTINE dis=NONE) header.from=gmail.com';

  it('parses each method with the domain it is about', () => {
    expect(parseAuthenticationResults(gmailPass)).toEqual([
      { method: 'dkim', result: 'pass', domain: 'gmail.com' },
      { method: 'spf', result: 'pass', domain: 'gmail.com' },
      { method: 'dmarc', result: 'pass', domain: 'gmail.com' },
    ]);
  });

  it.each([
    ['all pass', gmailPass, 'gmail.com', 'pass'],
    ['missing header', undefined, 'gmail.com', 'missing'],
    ['empty header', '  ', 'gmail.com', 'missing'],
    [
      'DMARC fails',
      'mx; spf=pass smtp.mailfrom=x@khaleejcargo.ae; dmarc=fail (p=REJECT) header.from=khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'SPF and DKIM both fail',
      'mx; dkim=fail header.d=khaleejcargo.ae; spf=fail smtp.mailfrom=x@khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'only SPF fails (aligned DKIM passes): a relay, accepted',
      'mx; dkim=pass header.d=khaleejcargo.ae; spf=fail smtp.mailfrom=x@khaleejcargo.ae',
      'khaleejcargo.ae',
      'pass',
    ],
    // B120: nothing passed, so it is refused (these were accepted when only explicit failures counted).
    [
      'SPF fails and there is no DKIM at all',
      'mx; spf=fail smtp.mailfrom=x@khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'spf=fail; dkim=none',
      'mx; spf=fail smtp.mailfrom=x@khaleejcargo.ae; dkim=none',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'softfail and none are not a pass',
      'mx; dkim=none; spf=softfail smtp.mailfrom=x@khaleejcargo.ae; dmarc=none header.from=khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'temperror is not a pass',
      'mx; spf=temperror smtp.mailfrom=x@khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'a failure about another domain does not count, aligned DKIM passes',
      'mx; dmarc=fail header.from=other.com; dkim=pass header.d=khaleejcargo.ae',
      'khaleejcargo.ae',
      'pass',
    ],
    [
      'DKIM passes for an unrelated domain (an attacker signing as themselves)',
      'mx; dkim=pass header.d=attacker.example; spf=pass smtp.mailfrom=bounce@attacker.example; dmarc=none header.from=khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'DKIM passes for a subdomain of the From domain (relaxed alignment)',
      'mx; dkim=pass header.d=mail.khaleejcargo.ae',
      'khaleejcargo.ae',
      'pass',
    ],
    [
      'SPF passes for an aligned envelope sender, no DKIM (Microsoft 365 without DKIM set up)',
      'mx; spf=pass smtp.mailfrom=imran@khaleej.co.ae; dkim=none; dmarc=none header.from=khaleej.co.ae',
      'khaleej.co.ae',
      'pass',
    ],
    [
      'two names under one public suffix are not aligned (co.ae is a suffix)',
      'mx; dkim=pass header.d=other.co.ae; spf=pass smtp.mailfrom=x@other.co.ae',
      'khaleej.co.ae',
      'fail',
    ],
    [
      'sibling subdomains are not aligned (strict without the public suffix list)',
      'mx; dkim=pass header.d=bounce.khaleej.ae',
      'sales.khaleej.ae',
      'fail',
    ],
    ['a signature for a bare suffix never aligns', 'mx; dkim=pass header.d=ae', 'khaleej.ae', 'fail'],
    [
      'SPF checked only the HELO name',
      'mx; spf=pass smtp.helo=mail.khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    ['a DMARC pass that names no domain', 'mx; dmarc=pass', 'khaleejcargo.ae', 'fail'],
    [
      'DMARC fails even though DKIM passes aligned',
      'mx; dkim=pass header.d=khaleejcargo.ae; dmarc=fail header.from=khaleejcargo.ae',
      'khaleejcargo.ae',
      'fail',
    ],
    [
      'a real Outlook.com forward',
      'mx; spf=pass (domain of imran@outlook.com designates 40.92.0.1 as permitted sender) smtp.mailfrom=imran@outlook.com; dkim=pass header.d=outlook.com header.s=selector1; dmarc=pass (p=NONE) header.from=outlook.com',
      'outlook.com',
      'pass',
    ],
  ] as const)('%s', (_label, header, domain, verdict) => {
    expect(authVerdict(header, domain).kind).toBe(verdict);
  });
});

describe('unwrapping inline forwards (B102)', () => {
  it('Outlook desktop and web: the rule, From / Sent / To / Subject', () => {
    const text = [
      'Please price this one, urgent.',
      '',
      'Imran Qureshi',
      'Operations, Khaleej Cargo',
      '',
      '________________________________',
      'From: Hassan Al Majid <hassan@almajidtrading.ae>',
      'Sent: Monday, October 26, 2026 9:41 AM',
      'To: Quotes <quotes@khaleejcargo.ae>; Imran Qureshi',
      '    <imran@khaleejcargo.ae>',
      'Cc: Accounts <accounts@almajidtrading.ae>',
      'Subject: RFQ: 480 kg DXB to FRA',
      '',
      'Dear team,',
      'Kindly quote air freight for 3 pallets, 480 kg, Dubai to Frankfurt.',
    ].join('\n');
    const r = unwrapInlineForward(text)!;
    expect(r.from).toEqual({ address: 'hassan@almajidtrading.ae', name: 'Hassan Al Majid' });
    expect(r.subject).toBe('RFQ: 480 kg DXB to FRA');
    expect(r.note).toContain('Please price this one');
    expect(r.body.startsWith('Dear team,')).toBe(true);
    expect(r.body).toContain('480 kg');
    expect(parseForwardDate(r.dateText, new Date('2026-10-27T00:00:00Z'))?.toISOString()).toBe(
      '2026-10-26T05:41:00.000Z',
    );
  });

  it('Outlook with [mailto:] and no rule line (older desktop, plain text)', () => {
    const r = unwrapInlineForward(
      [
        '-----Original Message-----',
        'From: Hassan [mailto:hassan@almajidtrading.ae]',
        'Sent: 26 October 2026 09:41',
        'Subject: Booking KCS-10318',
        '',
        'See attached B/L.',
      ].join('\n'),
    )!;
    expect(r.from).toEqual({ address: 'hassan@almajidtrading.ae', name: 'Hassan' });
    expect(r.body).toBe('See attached B/L.');
  });

  it('Gmail: "---------- Forwarded message ---------"', () => {
    const r = unwrapInlineForward(
      [
        'fyi',
        '',
        '---------- Forwarded message ---------',
        'From: Lena Fischer <lena@horizonfoods.de>',
        'Date: Mon, 26 Oct 2026 at 09:12',
        'Subject: Rate request 2x40HC Jebel Ali - Hamburg',
        'To: <sales@khaleejcargo.ae>',
        '',
        '',
        'Hello, please send your best rate for 2x40HC.',
      ].join('\n'),
    )!;
    expect(r.from.address).toBe('lena@horizonfoods.de');
    expect(r.subject).toBe('Rate request 2x40HC Jebel Ali - Hamburg');
    expect(r.note).toBe('fyi');
    expect(r.body).toBe('Hello, please send your best rate for 2x40HC.');
    expect(parseForwardDate(r.dateText, new Date('2026-10-27T00:00:00Z'))?.toISOString()).toBe(
      '2026-10-26T05:12:00.000Z',
    );
  });

  it('Apple Mail: "Begin forwarded message:" with Subject before Date', () => {
    const r = unwrapInlineForward(
      [
        'Sent from my iPhone',
        '',
        'Begin forwarded message:',
        '',
        'From: "Zenith Electronics" <ops@zenith-elec.com>',
        'Subject: Invoice INV-2207 for KCS-10322',
        'Date: 26 October 2026 at 14:03:11 GST',
        'To: accounts@khaleejcargo.ae',
        '',
        'Please find our invoice attached.',
      ].join('\n'),
    )!;
    expect(r.from).toEqual({ address: 'ops@zenith-elec.com', name: 'Zenith Electronics' });
    expect(r.subject).toBe('Invoice INV-2207 for KCS-10322');
    expect(parseForwardDate(r.dateText, new Date('2026-10-27T00:00:00Z'))?.toISOString()).toBe(
      '2026-10-26T10:03:11.000Z',
    );
  });

  it('Arabic Outlook: من / تاريخ الإرسال / إلى / الموضوع', () => {
    const r = unwrapInlineForward(
      [
        'يرجى التسعير',
        '',
        '________________________________',
        'من: شركة الفجر لمواد البناء <info@alfajr-bm.ae>',
        'تاريخ الإرسال: الاثنين، ٢٦ أكتوبر ٢٠٢٦ ٩:٤١ ص',
        'إلى: quotes@khaleejcargo.ae',
        'الموضوع: طلب عرض سعر شحن بحري',
        '',
        'السلام عليكم، نرجو تزويدنا بسعر شحن حاوية ٤٠ قدم من جبل علي إلى الدمام.',
      ].join('\n'),
    )!;
    expect(r.from).toEqual({ address: 'info@alfajr-bm.ae', name: 'شركة الفجر لمواد البناء' });
    expect(r.subject).toBe('طلب عرض سعر شحن بحري');
    expect(r.note).toBe('يرجى التسعير');
    expect(r.body).toContain('جبل علي');
    expect(parseForwardDate(r.dateText, new Date('2026-10-27T00:00:00Z'))?.toISOString()).toBe(
      '2026-10-26T05:41:00.000Z',
    );
  });

  it('Arabic Gmail marker', () => {
    const r = unwrapInlineForward(
      [
        '---------- الرسالة المعاد توجيهها ---------',
        'من: Ahmed <ahmed@gulfsteel.ae>',
        'Date: 26 Oct 2026 10:00',
        'Subject: Booking',
        '',
        'body',
      ].join('\n'),
    )!;
    expect(r.from.address).toBe('ahmed@gulfsteel.ae');
  });

  it('no forward inside → null (the caller keeps the email as it is)', () => {
    expect(unwrapInlineForward('Hi, just checking on KCS-10318.\nThanks')).toBeNull();
    // A header block without an address cannot name the original sender.
    expect(
      unwrapInlineForward('---------- Forwarded message ---------\nFrom: Hassan\nDate: today\n\nbody'),
    ).toBeNull();
  });

  it('nested forwards: unwrapped while the sender is one of the client’s people', () => {
    const inner = [
      '---------- Forwarded message ---------',
      'From: Hassan <hassan@almajidtrading.ae>',
      'Date: Mon, 26 Oct 2026 at 08:00',
      'Subject: RFQ',
      '',
      'Please quote 480 kg.',
    ].join('\n');
    const text = [
      'Can Marsa price this?',
      '',
      '---------- Forwarded message ---------',
      'From: Sara <sara@khaleejcargo.ae>',
      'Date: Mon, 26 Oct 2026 at 09:00',
      'Subject: Fwd: RFQ',
      '',
      'Imran, this one is yours.',
      '',
      inner,
    ].join('\n');
    const internal = (a: string) => a.endsWith('@khaleejcargo.ae');
    const r = unwrapForwardChain(text, internal)!;
    expect(r.from.address).toBe('hassan@almajidtrading.ae');
    expect(r.depth).toBe(2);
    expect(r.subject).toBe('RFQ');
    expect(r.note).toBe('Can Marsa price this?\n\nImran, this one is yours.');
    expect(r.body).toBe('Please quote 480 kg.');
    // A customer's own forward inside is their content, not unwrapped further.
    const fromCustomer = unwrapForwardChain(inner.replace('Hassan <hassan', 'Ops <ops'), () => false)!;
    expect(fromCustomer.depth).toBe(1);
  });

  it("a colleague's reply inside a forward is where it stops: their price is not a customer's request", () => {
    const text = [
      'FYI, quoted.',
      '',
      '________________________________',
      'From: Sara <sara@khaleejcargo.ae>',
      'Sent: Monday, October 26, 2026 10:00 AM',
      'To: Hassan <hassan@almajidtrading.ae>',
      'Subject: RE: RFQ 480 kg DXB-FRA',
      '',
      'Dear Hassan, our price is AED 5,000.',
      '',
      '________________________________',
      'From: Hassan <hassan@almajidtrading.ae>',
      'Sent: Monday, October 26, 2026 9:41 AM',
      'Subject: RFQ 480 kg DXB-FRA',
      '',
      'Please quote 480 kg.',
    ].join('\n');
    const r = unwrapForwardChain(text, (a) => a.endsWith('@khaleejcargo.ae'))!;
    expect(r.from.address).toBe('sara@khaleejcargo.ae');
    expect(r.depth).toBe(1);
  });

  it('parseFromValue and subject prefixes', () => {
    expect(parseFromValue('hassan@x.ae')).toEqual({ address: 'hassan@x.ae', name: null });
    expect(parseFromValue('Hassan')).toBeNull();
    expect(stripForwardPrefixes('Fwd: FW: RE: RFQ DXB-FRA')).toBe('RFQ DXB-FRA');
    expect(stripForwardPrefixes('TR: Booking')).toBe('Booking');
    expect(stripForwardPrefixes('Fwd:')).toBe('Fwd:');
  });

  it('dates that cannot be trusted are dropped', () => {
    const now = new Date('2026-10-27T00:00:00Z');
    expect(parseForwardDate('yesterday', now)).toBeNull();
    expect(parseForwardDate(null, now)).toBeNull();
    // After the forward itself: never a date in the future.
    expect(parseForwardDate('Mon, 30 Nov 2026 at 09:00', now)).toBeNull();
  });

  it('header blocks: a blank line before From, the body right after Subject, a wrapped Cc', () => {
    const r = unwrapInlineForward(
      [
        'Begin forwarded message:',
        '',
        '',
        'From: Ops <ops@zenith.test>',
        'Subject: Booking',
        'Cc: a@zenith.test,',
        '    b@zenith.test',
        'Body starts here without a blank line.',
      ].join('\n'),
    )!;
    expect(r.from.address).toBe('ops@zenith.test');
    expect(r.body).toBe('Body starts here without a blank line.');
    // A non-field line after a field that does not wrap ends the block too.
    const s2 = unwrapInlineForward(
      ['---------- Forwarded message ---------', 'From: a@b.test', 'Subject: x', '  indented body'].join(
        '\n',
      ),
    )!;
    expect(s2.body).toBe('indented body');
    // A blank line inside the block before From (some clients put Subject first).
    const s3 = unwrapInlineForward(
      ['Begin forwarded message:', 'Subject: x', '', 'From: c@d.test', '', 'Hi'].join('\n'),
    )!;
    expect(s3.from.address).toBe('c@d.test');
    expect(s3.body).toBe('Hi');
  });

  it('Authentication-Results variants: SPF by HELO, DKIM by header.i, DMARC without a domain', () => {
    expect(
      parseAuthenticationResults('mx; spf=fail smtp.helo=mail.x.test; dkim=fail header.i=@x.test'),
    ).toEqual([
      { method: 'spf', result: 'fail', domain: 'mail.x.test', fromHelo: true },
      { method: 'dkim', result: 'fail', domain: 'x.test' },
    ]);
    expect(authVerdict('mx; dmarc=fail', 'x.test').kind).toBe('fail');
    expect(authVerdict('mx; dmarc=fail', 'x.test')).toEqual({
      kind: 'fail',
      reason: 'DMARC failed for x.test',
    });
    expect(authVerdict('mx; dmarc=pass header.from=x.test', null)).toEqual({
      kind: 'fail',
      reason: 'The sender has no domain to authenticate',
    });
    expect(authVerdict('mx; spf=fail; dkim=fail', 'x.test')).toEqual({
      kind: 'fail',
      reason: 'No SPF, DKIM or DMARC pass for x.test',
    });
    expect(parseAuthenticationResults('mx; garbage; auth=pass')).toEqual([
      { method: 'auth', result: 'pass', domain: null },
    ]);
  });

  it('Arabic afternoon times and explicit zones', () => {
    const now = new Date('2026-10-27T00:00:00Z');
    expect(parseForwardDate('الاثنين، ٢٦ أكتوبر ٢٠٢٦ ٣:١٥ م', now)?.toISOString()).toBe(
      '2026-10-26T11:15:00.000Z',
    );
    expect(parseForwardDate('Mon, 26 Oct 2026 09:00:00 +0000', now)?.toISOString()).toBe(
      '2026-10-26T09:00:00.000Z',
    );
    expect(parseForwardDate('1 Jan 1990 10:00', now)).toBeNull();
  });
});

describe('trusted Authentication-Results headers (B102 review)', () => {
  it('one header per check from our server is merged; a header from another server ends them', () => {
    const trusted = trustedAuthHeaders([
      'mx.spacemail.com; dkim=none',
      'mx.spacemail.com; dmarc=fail header.from=khaleej.ae',
      'evil.example; dmarc=pass header.from=khaleej.ae',
      'mx.spacemail.com; dmarc=pass header.from=khaleej.ae',
    ]);
    expect(trusted).toHaveLength(2);
    expect(authVerdict(trusted, 'khaleej.ae').kind).toBe('fail');
    expect(trustedAuthHeaders([])).toEqual([]);
    // Without a server id only the topmost header is trusted.
    expect(trustedAuthHeaders(['spf=pass', 'spf=fail'])).toEqual(['spf=pass']);
  });

  it('with our server pinned, only its topmost header counts: one below it carrying our id can be forged', () => {
    // Spacemail writes one combined header (B102). A sender can add their own "Authentication-Results:
    // asp-relay-spacemail…; dmarc=pass" below it; with no DMARC record on the domain it would pass.
    const id = SPACEMAIL_AUTHSERV_ID;
    const trusted = trustedAuthHeaders(
      [
        `${id}; dmarc=none header.from=khaleej.ae; spf=softfail smtp.mailfrom=khaleej.ae`,
        `${id}; dmarc=pass header.from=khaleej.ae`,
      ],
      id,
    );
    expect(trusted).toHaveLength(1);
    expect(authVerdict(trusted, 'khaleej.ae').kind).not.toBe('pass');
  });

  it('a header without a server id keeps its first method', () => {
    expect(
      parseAuthenticationResults('spf=fail smtp.mailfrom=a@x.test; dkim=fail header.d=x.test'),
    ).toHaveLength(2);
    expect(authVerdict('spf=fail smtp.mailfrom=a@x.test; dkim=fail header.d=x.test', 'x.test').kind).toBe(
      'fail',
    );
  });
});

describe('the real Spacemail header (delivery to demo@usemarsa.com, 2026-10-27)', () => {
  const real = [
    'asp-relay-spacemail.jellyfish.systems; dkim=pass header.d=gmail.com header.s=20260707 header.b=CeJ2EuC+;',
    'spf=pass (asp-relay-spacemail.jellyfish.systems: domain of nbacha59@gmail.com designates 209.85.215.177 as permitted sender) smtp.mailfrom=nbacha59@gmail.com;',
    'dmarc=pass (policy=none) header.from=gmail.com; arc=pass ("google.com:s=arc-20260327:i=1")',
  ].join(' ');

  it('is trusted under the pinned id and passes for gmail.com', () => {
    const trusted = trustedAuthHeaders([real], SPACEMAIL_AUTHSERV_ID);
    expect(trusted).toEqual([real]);
    expect(authVerdict(trusted, 'gmail.com')).toEqual({ kind: 'pass', by: 'dmarc' });
    expect(parseAuthenticationResults(real).map((r) => [r.method, r.result, r.domain])).toEqual([
      ['dkim', 'pass', 'gmail.com'],
      ['spf', 'pass', 'gmail.com'],
      ['dmarc', 'pass', 'gmail.com'],
      ['arc', 'pass', null],
    ]);
  });

  it('a topmost header from another server is not ours: nothing is trusted', () => {
    expect(
      trustedAuthHeaders(['evil.example; dmarc=fail header.from=gmail.com', real], SPACEMAIL_AUTHSERV_ID),
    ).toEqual([]);
  });

  it('routes by X-Original-To when Delivered-To is the shared mailbox itself', () => {
    const r = routeForward(
      {
        'delivered-to': ['pilot@usemarsa.com'],
        'x-original-to': ['<demo@usemarsa.com>'],
        to: ['demo@usemarsa.com'],
      },
      new Map([['demo@usemarsa.com', A]]),
    );
    expect(r).toEqual({ kind: 'tenant', tenantId: A, alias: 'demo@usemarsa.com', header: 'x-original-to' });
  });
});

describe('French forwards (B102, a real Gmail in French on 2026-10-27)', () => {
  it('Gmail in French mixes "De :" with English labels and a French date', () => {
    const r = unwrapInlineForward(
      [
        '---------- Forwarded message ---------',
        'De : Nawfel <nbacha59@gmail.com>',
        'Date: mar. 27 oct. 2026 à 19:52',
        'Subject: quote request',
        'To: Nawfel <nbacha59@gmail.com>',
        '',
        '',
        'Please quote air freight Dubai to Frankfurt: 3 pallets, 120×80×110 cm each, 480 kg total, general cargo, ready 3 Nov.',
      ].join('\n'),
    )!;
    expect(r.from).toEqual({ address: 'nbacha59@gmail.com', name: 'Nawfel' });
    expect(r.subject).toBe('quote request');
    expect(r.body).toMatch(/^Please quote air freight/);
    expect(parseForwardDate(r.dateText, new Date('2026-10-28T00:00:00Z'))?.toISOString()).toBe(
      '2026-10-27T15:52:00.000Z',
    );
  });

  it('Outlook in French: De / Envoyé / À / Objet', () => {
    const r = unwrapInlineForward(
      [
        'Merci de chiffrer.',
        '',
        '________________________________',
        'De : Hassan Al Majid <hassan@almajidtrading.ae>',
        'Envoyé : lundi 26 octobre 2026 09:41',
        'À : quotes@khaleejcargo.ae',
        'Objet : Demande de prix DXB-FRA',
        '',
        'Bonjour, merci de coter 480 kg.',
      ].join('\n'),
    )!;
    expect(r.from.address).toBe('hassan@almajidtrading.ae');
    expect(r.subject).toBe('Demande de prix DXB-FRA');
    expect(r.body).toBe('Bonjour, merci de coter 480 kg.');
    expect(parseForwardDate(r.dateText, new Date('2026-10-28T00:00:00Z'))?.toISOString()).toBe(
      '2026-10-26T05:41:00.000Z',
    );
  });

  it('Apple Mail in French', () => {
    const r = unwrapInlineForward(
      ['Début du message réexpédié :', '', 'De: Ops <ops@zenith.test>', 'Objet: Booking', '', 'Corps'].join(
        '\n',
      ),
    )!;
    expect(r.from.address).toBe('ops@zenith.test');
    expect(r.subject).toBe('Booking');
  });
});

describe('forwardedSenderNote (B102)', () => {
  it('names who forwarded it and says the sender inside is not verified', () => {
    expect(forwardedSenderNote({ forwardedByName: 'Imran Qureshi', forwardedByAddress: 'imran@k.ae' })).toBe(
      'Forwarded by Imran Qureshi · sender not verified',
    );
    expect(forwardedSenderNote({ forwardedByName: null, forwardedByAddress: 'imran@k.ae' })).toBe(
      'Forwarded by imran@k.ae · sender not verified',
    );
    expect(forwardedSenderNote({})).toBeNull();
  });
});
