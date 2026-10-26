import type { Rules } from './rules';

// How a draft reads before anyone sees it (02 §2.2): which language it is written in, the tenant's digits
// in Arabic, and whose name signs it.

/** The customer's language when the tenant replies in it (and it is known), else the tenant's default. */
export function draftLanguage(rules: Rules, customer: string | null | undefined): 'en' | 'ar' {
  const { replyInCustomerLanguage, draftDefault } = rules.general.languages;
  return replyInCustomerLanguage && (customer === 'ar' || customer === 'en') ? customer : draftDefault;
}

const INDIC = '٠١٢٣٤٥٦٧٨٩';
/**
 * Western digits as Arabic-Indic (٠–٩) in prose, for tenants who prefer them in Arabic (02 §3.6 edge case 8).
 * Numbers inside references, codes, addresses, links and phone numbers stay as written: they are copied,
 * typed and searched that way.
 */
export function arabicIndicDigits(text: string): string {
  return text
    .split(PROTECTED)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(PROSE_NUMBER, indic)))
    .join('');
}

/** Links, email addresses and phone numbers (+971 50 111 2233): copied as written. */
const PROTECTED = /(https?:\/\/\S+|\S+@\S+|\+\d[\d\s-]{6,}\d)/;
/** A number standing on its own, not part of a reference (KCS-10318, MSCU6612083, Q-1194). */
const PROSE_NUMBER = /(^|[^\p{L}\d\-/#_])(\d+(?:[.,]\d+)*)(?=$|[^\p{L}\d\-/#_]|[.,](?!\d))/gu;
const indic = (_m: string, before: string, n: string) =>
  before +
  n
    .replace(/\d/g, (d) => INDIC[Number(d)]!)
    .replace(/,/g, '٬')
    .replace(/\./g, '٫');

/**
 * The draft signed by the person approving it (general.signatureByUser): the colleague named above the
 * company's name at the end is replaced by the approver. A sign-off someone edited is left as it is.
 */
export function signAs(
  body: string,
  /** `approver` null: signed by the company alone (a policy sent it, no person did, 02 §2.5.3). */
  input: { signers: string[]; approver: string | null; company: string },
): string {
  for (const name of input.signers) {
    const block = `\n${name}\n${input.company}`;
    if (name !== input.approver && body.trimEnd().endsWith(block)) {
      const end = body.trimEnd();
      const signer = input.approver ? `\n${input.approver}` : '';
      return `${end.slice(0, end.length - block.length)}${signer}\n${input.company}${body.slice(end.length)}`;
    }
  }
  return body;
}

type Message = { language?: unknown; body?: unknown; subject?: unknown };

/** Every message of a payload (`message`, `requests[].message`) restyled for the tenant's display rules. */
export function styleMessages(payload: unknown, rules: Rules): unknown {
  if (rules.display.digits !== 'arabic_indic') return payload;
  const style = (m: Message): Message =>
    m.language === 'ar'
      ? {
          ...m,
          ...(typeof m.body === 'string' ? { body: arabicIndicDigits(m.body) } : {}),
          ...(typeof m.subject === 'string' ? { subject: arabicIndicDigits(m.subject) } : {}),
        }
      : m;
  if (!payload || typeof payload !== 'object') return payload;
  const p = payload as { message?: Message; requests?: Array<{ message?: Message }> };
  return {
    ...p,
    ...(p.message ? { message: style(p.message) } : {}),
    ...(Array.isArray(p.requests)
      ? { requests: p.requests.map((r) => (r.message ? { ...r, message: style(r.message) } : r)) }
      : {}),
  };
}
