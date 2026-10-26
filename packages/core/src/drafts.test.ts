import { describe, expect, it } from 'vitest';
import { arabicIndicDigits, draftLanguage, signAs, styleMessages } from './drafts';
import { DEFAULT_RULES, type Rules } from './rules';

const withLanguages = (replyInCustomerLanguage: boolean, draftDefault: 'en' | 'ar'): Rules => ({
  ...DEFAULT_RULES,
  general: { ...DEFAULT_RULES.general, languages: { ui: 'en', draftDefault, replyInCustomerLanguage } },
});

describe('draftLanguage (02 §2.2 general.languages)', () => {
  it.each([
    [true, 'en', 'ar', 'ar'],
    [true, 'ar', null, 'ar'],
    [true, 'en', null, 'en'],
    // Replying in the company's language whatever the customer writes.
    [false, 'en', 'ar', 'en'],
    [false, 'ar', 'en', 'ar'],
  ] as const)('reply in theirs %s, default %s, customer %s → %s', (reply, def, customer, language) =>
    expect(draftLanguage(withLanguages(reply, def), customer)).toBe(language),
  );
});

describe('arabicIndicDigits (02 §3.6 edge case 8, display.digits)', () => {
  it.each([
    ['السعر 5,816 درهم', 'السعر ٥٬٨١٦ درهم'],
    ['الوصول يوم 29 أكتوبر', 'الوصول يوم ٢٩ أكتوبر'],
    ['الوزن 1240.5 كجم', 'الوزن ١٢٤٠٫٥ كجم'],
    // References, containers, emails, links and times stay as written: they are typed and searched as such.
    ['الشحنة KCS-10318 والحاوية MSCU6612083', 'الشحنة KCS-10318 والحاوية MSCU6612083'],
    ['راسلنا على ops2@kanzara.ae', 'راسلنا على ops2@kanzara.ae'],
    ['Q-1194 عرض', 'Q-1194 عرض'],
    ['https://usemarsa.com/q/123', 'https://usemarsa.com/q/123'],
    ['+971 50 111 2233', '+971 50 111 2233'],
  ])('%s', (text, out) => expect(arabicIndicDigits(text)).toBe(out));
});

describe('signAs (general.signatureByUser)', () => {
  const body =
    'Dear Hassan,\n\nPlease find our offer.\n\nBest regards,\nReema Nasser\nKanzara Cargo Services';
  it('the approver signs instead of the colleague named on the draft', () => {
    expect(
      signAs(body, {
        signers: ['Reema Nasser', 'Omar Ali'],
        approver: 'Sara Ahmed',
        company: 'Kanzara Cargo Services',
      }),
    ).toBe('Dear Hassan,\n\nPlease find our offer.\n\nBest regards,\nSara Ahmed\nKanzara Cargo Services');
  });
  it('sent by a policy, signed by the company alone', () => {
    expect(
      signAs(body, { signers: ['Reema Nasser'], approver: null, company: 'Kanzara Cargo Services' }),
    ).toBe('Dear Hassan,\n\nPlease find our offer.\n\nBest regards,\nKanzara Cargo Services');
  });
  it('a body signed otherwise (edited, or by the company) is left alone', () => {
    const edited = body.replace('Reema Nasser\n', 'Reema N.\n');
    expect(
      signAs(edited, {
        signers: ['Reema Nasser'],
        approver: 'Sara Ahmed',
        company: 'Kanzara Cargo Services',
      }),
    ).toBe(edited);
  });
});

describe('styleMessages', () => {
  it('turns digits Arabic-Indic in Arabic messages only, when the tenant prefers them', () => {
    const rules: Rules = { ...DEFAULT_RULES, display: { ...DEFAULT_RULES.display, digits: 'arabic_indic' } };
    const payload = {
      quoteId: 'q',
      message: { channel: 'email', language: 'ar', subject: 'عرض 12', body: 'السعر 5,816 درهم', to: [] },
      requests: [
        { message: { channel: 'email', language: 'en', subject: 'Rate 12', body: 'Price 5,816', to: [] } },
      ],
    };
    const styled = styleMessages(payload, rules) as typeof payload;
    expect(styled.message.body).toBe('السعر ٥٬٨١٦ درهم');
    expect(styled.message.subject).toBe('عرض ١٢');
    expect(styled.requests[0]!.message.body).toBe('Price 5,816');
    expect(styleMessages(payload, DEFAULT_RULES)).toEqual(payload);
  });
});
