import { describe, expect, it } from 'vitest';
import {
  bounceDetails,
  attachmentHandling,
  emailDomain,
  isAutoReply,
  isDeliveryFailure,
  isFreeMailDomain,
  isNewsletter,
  isNoiseAttachment,
  isOwnPeople,
  isSentByMarsa,
  truncateForAi,
  samePhone,
} from './inbound';

describe('sender domains (02 §3.1 step 3)', () => {
  it.each([
    ['Hassan <hassan@AlMajidTrading.ae>'.replace(/.*</, '').replace('>', ''), 'almajidtrading.ae'],
    ['no-at-sign', null],
    ['x@localhost', null],
    [null, null],
  ])('emailDomain(%s)', (input, out) => expect(emailDomain(input)).toBe(out));

  it.each([
    ['gmail.com', true],
    ['yahoo.co.uk', true],
    ['outlook.sa', true],
    ['kanzaracargo.ae', false],
    ['mycompanymail.ae', false],
  ])('isFreeMailDomain(%s)', (domain, free) => expect(isFreeMailDomain(domain)).toBe(free));

  it('honours the tenant’s extra free-mail domains', () =>
    expect(isFreeMailDomain('emirates.net.ae', ['emirates.net.ae'])).toBe(true));

  it.each([
    ['imran@khaleejcargo.ae', true], // a colleague who is not a Marsa user, same company domain
    ['OWNER@KhaleejCargo.ae', true],
    ['khalid.owner@gmail.com', true], // the owner's own Gmail is listed as a user
    ['someone@gmail.com', false], // a free-mail domain names no company
    ['hassan@almajidtrading.ae', false],
    [null, false],
  ])("isOwnPeople(%s): the client's own people are never filed as a customer", (address, own) =>
    expect(isOwnPeople(address, ['owner@khaleejcargo.ae', 'khalid.owner@gmail.com'])).toBe(own),
  );
});

describe('ignore rules (02 §3.1 step 2)', () => {
  it.each([
    [{ 'Auto-Submitted': 'auto-replied' }, 'Re: KCS-10318', true],
    [{ 'auto-submitted': 'no' }, 'Re: KCS-10318', false],
    // RFC 3834 "auto-generated": billing systems sending invoices, carrier booking confirmations.
    [{ 'Auto-Submitted': 'auto-generated' }, 'Invoice INV-20931 for KCS-10318', false],
    [{ 'X-Autoreply': 'yes' }, 'Hello', true],
    [{ Precedence: 'auto_reply' }, 'Hello', true],
    [{}, 'Automatic reply: KCS-10318 documents', true],
    [{}, 'Out of Office: back 2 Nov', true],
    [{}, 'رد تلقائي: خارج المكتب', true],
    [{}, 'Re: out of office hours delivery', false],
  ])('isAutoReply(%j, %s)', (headers, subject, auto) => expect(isAutoReply(headers, subject)).toBe(auto));

  it('a newsletter has List-Unsubscribe and no references', () => {
    expect(isNewsletter({ 'List-Unsubscribe': '<mailto:x>' }, 0)).toBe(true);
    expect(isNewsletter({ 'List-Unsubscribe': '<mailto:x>' }, 2)).toBe(false);
    expect(isNewsletter({}, 0)).toBe(false);
  });
});

describe('attachments (step 1, edge case 10)', () => {
  it.each([
    [{ filename: 'image001.png', contentType: 'image/png', sizeBytes: 4_000, isInline: true }, true],
    [{ filename: 'logo.png', contentType: 'image/png', sizeBytes: 30_000, isInline: false }, true],
    [
      { filename: 'damaged-carton.jpg', contentType: 'image/jpeg', sizeBytes: 900_000, isInline: false },
      false,
    ],
    [{ filename: 'photo.jpg', contentType: 'image/jpeg', sizeBytes: 300_000, isInline: true }, false],
    [{ filename: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 4_000, isInline: true }, false],
  ])('isNoiseAttachment %#', (a, noise) => expect(isNoiseAttachment(a)).toBe(noise));

  it.each([
    ['invite.ics', 'text/calendar', 'skip'],
    ['forwarded.eml', 'message/rfc822', 'unpack'],
    ['B-L draft.pdf', 'application/pdf', 'store'],
  ] as const)('attachmentHandling(%s)', (filename, contentType, handling) =>
    expect(attachmentHandling({ filename, contentType })).toBe(handling),
  );
});

describe('truncateForAi (edge case 8)', () => {
  it('keeps short bodies and flags long ones', () => {
    expect(truncateForAi('short')).toEqual({ text: 'short', truncated: false });
    const long = truncateForAi('x'.repeat(9000));
    expect(long.text).toHaveLength(8000);
    expect(long.truncated).toBe(true);
  });
});

describe('review fixes (B52)', () => {
  it.each([
    ['mailer-daemon@kcs.ae', 'Mail delivery failed', true],
    ['postmaster@outlook.com', 'Anything', true],
    ['someone@x.ae', 'Undeliverable: Your quote Q-1190', true],
    ['someone@x.ae', 'Delivery Status Notification (Failure)', true],
    ['someone@x.ae', 'Re: delivery schedule', false],
  ])('isDeliveryFailure(%s, %s)', (from, subject, expected) =>
    expect(isDeliveryFailure(from, subject)).toBe(expected),
  );

  it('recognises Marsa’s own email by its header', () => {
    expect(isSentByMarsa({ 'x-marsa-approval-id': 'a1:0' })).toBe(true);
    expect(isSentByMarsa({})).toBe(false);
  });

  it('treats Precedence bulk/junk like a newsletter, unless it carries references', () => {
    expect(isNewsletter({ Precedence: 'bulk' }, 0)).toBe(true);
    expect(isNewsletter({ precedence: 'junk' }, 0)).toBe(true);
    expect(isNewsletter({ Precedence: 'bulk' }, 1)).toBe(false);
  });

  it('says in the AI text that a long body was cut, within the limit', () => {
    const { text, truncated } = truncateForAi('x'.repeat(20_000));
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThanOrEqual(8000);
    expect(text).toContain('[Message truncated: 20,000 characters in total]');
  });
});

describe('samePhone', () => {
  it('matches phone numbers whatever the spacing', () => {
    expect(samePhone('+971 50 123 0001', '+971501230001')).toBe(true);
    expect(samePhone('00971501230001', '+971501230001')).toBe(true);
    expect(samePhone('+971501230002', '+971501230001')).toBe(false);
    expect(samePhone('', '')).toBe(false);
    expect(samePhone(null, '+971501230001')).toBe(false);
  });
});

describe('bounceDetails (02 §3.3 edge case: a chase bounced)', () => {
  it('reads the original Message-ID, the failed recipient and the reason from an Exchange NDR', () => {
    const body = [
      "Your message to chen@ningbohengda.example couldn't be delivered.",
      "The email address couldn't be found.",
      '',
      'Reporting-MTA: dns;AM0PR01.prod.outlook.com',
      'Final-Recipient: rfc822;chen@ningbohengda.example',
      'Action: failed',
      'Diagnostic-Code: smtp;550 5.1.1 RESOLVER.ADR.RecipNotFound; not found',
      '',
      'Message-ID: <marsa-approval-123@kanzaracargo.ae>',
    ].join('\n');
    const d = bounceDetails(body, { 'in-reply-to': '<marsa-approval-123@kanzaracargo.ae>' });
    expect(d.messageIds).toEqual(['<marsa-approval-123@kanzaracargo.ae>']);
    expect(d.recipients).toEqual(['chen@ningbohengda.example']);
    expect(d.reason).toBe('550 5.1.1 RESOLVER.ADR.RecipNotFound; not found');
  });

  it('a plain bounce with only a sentence still gives the recipient and the reason', () => {
    const d = bounceDetails(
      'Delivery to the following recipients failed.\n\n   ops@example.com\n\nUser unknown',
    );
    expect(d.recipients).toEqual(['ops@example.com']);
    expect(d.reason).toBe('User unknown');
    expect(bounceDetails(null)).toEqual({ messageIds: [], recipients: [], reason: null });
  });
});

describe('bounceDetails: the returned email first (final review)', () => {
  it('puts the quoted Message-ID before In-Reply-To and the thread’s older ids', () => {
    const text =
      'Delivery has failed.\n\n--- Original message ---\nMessage-ID: <chase-2@marsa.example>\nSubject: KCS-10318\n';
    const d = bounceDetails(text, {
      'in-reply-to': '<chase-2@marsa.example>',
      references: '<quote-1@marsa.example> <chase-2@marsa.example>',
    });
    expect(d.messageIds).toEqual(['<chase-2@marsa.example>', '<quote-1@marsa.example>']);
  });
});
