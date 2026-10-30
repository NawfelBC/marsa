// Normalisation for matching names and emails (03 §3.2, 02 §3.1). Pure functions.

const LEGAL_SUFFIXES = [
  'l l c',
  'llc',
  'fze',
  'fzco',
  'fz llc',
  'fzc',
  'pvt ltd',
  'private limited',
  'pvt',
  'ltd',
  'limited',
  'co ltd',
  'co',
  'company',
  'inc',
  'incorporated',
  'corp',
  'corporation',
  'gmbh',
  'plc',
  'sa',
  'wll',
  'w l l',
  'est',
  'establishment',
  'ذ م م',
];

const ARABIC_DIACRITICS = /[ً-ٰٟـ]/g;

/** Lowercase, punctuation-free, single-spaced, legal suffixes and "&" stripped. Keeps Arabic script. */
export function normalizeOrganizationName(name: string): string {
  let value = name
    .normalize('NFKC')
    .replace(ARABIC_DIACRITICS, '')
    .toLowerCase()
    .replace(/[.,'"()&/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let changed = true;
  while (changed && value) {
    changed = false;
    for (const suffix of LEGAL_SUFFIXES) {
      if (value === suffix) break;
      if (value.endsWith(` ${suffix}`)) {
        value = value.slice(0, -(suffix.length + 1)).trim();
        changed = true;
      }
    }
  }
  return value;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailDomain(email: string): string | null {
  const at = email.trim().lastIndexOf('@');
  if (at < 1 || at === email.trim().length - 1) return null;
  return email
    .trim()
    .slice(at + 1)
    .toLowerCase();
}

const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'yandex.com',
  'zoho.com',
  'qq.com',
  '163.com',
  '126.com',
  'rediffmail.com',
]);

export function isFreeMailDomain(domain: string): boolean {
  return FREE_MAIL.has(domain.toLowerCase());
}

const LEGAL_SUFFIX =
  /[\s,]+(L\.?L\.?C\.?|Ltd\.?|Limited|Co\.|Company|Pvt\.? Ltd\.?|Private Limited|FZE|FZCO|FZ-LLC|GmbH|Inc\.?|S\.?A\.?)$/i;

/** The name lists show: without the legal suffix ("Al Noor Trading", not "Al Noor Trading LLC"). */
export function displayOrganizationName(name: string): string {
  let out = name.trim();
  for (let i = 0; i < 3 && LEGAL_SUFFIX.test(out); i++) out = out.replace(LEGAL_SUFFIX, '').trim();
  return out || name.trim();
}

// Words that describe the business rather than name it ("Al Majid Trading" is "Al Majid" in a short line).
const GENERIC_TAIL = /\s+(General Trading|Trading|Group|Enterprises|Industries|International)$/i;

/** The name a busy line uses: no legal suffix, no generic tail, never less than two words. */
export function shortOrganizationName(name: string): string {
  const display = displayOrganizationName(name);
  const short = display.replace(GENERIC_TAIL, '').trim();
  return short.split(/\s+/).length >= 2 ? short : display;
}
