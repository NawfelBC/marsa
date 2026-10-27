// Currencies as printed on Gulf invoices and replies ("Dhs", "US$", "ر.س", "KD") to ISO 4217 codes (B154).
// An unknown or missing currency is null, never a guess: the caller sends the document to a person.

const ALIASES: Record<string, string> = {
  // UAE dirham
  AED: 'AED',
  DHS: 'AED',
  DH: 'AED',
  DIRHAM: 'AED',
  DIRHAMS: 'AED',
  'د.إ': 'AED',
  'د.ا': 'AED',
  درهم: 'AED',
  // US dollar
  $: 'USD',
  US$: 'USD',
  USD: 'USD',
  USDOLLAR: 'USD',
  // Euro, pound
  '€': 'EUR',
  EUR: 'EUR',
  EURO: 'EUR',
  EUROS: 'EUR',
  '£': 'GBP',
  GBP: 'GBP',
  // Saudi riyal
  SAR: 'SAR',
  SR: 'SAR',
  'ر.س': 'SAR',
  ريال: 'SAR',
  // Indian rupee
  INR: 'INR',
  RS: 'INR',
  '₹': 'INR',
  // Qatar, Oman, Kuwait, Bahrain
  QAR: 'QAR',
  QR: 'QAR',
  OMR: 'OMR',
  RO: 'OMR',
  KWD: 'KWD',
  KD: 'KWD',
  BHD: 'BHD',
  BD: 'BHD',
};

/**
 * The ISO 4217 code of a currency as printed: an alias in the table, else three Latin letters as they
 * are ("CNY"). Null when it is missing or not recognised ("Dollars" could be USD or SGD).
 */
export function normalizeCurrency(printed: string | null | undefined): string | null {
  if (printed === null || printed === undefined) return null;
  const key = printed
    .normalize('NFKC')
    .trim()
    .toUpperCase()
    .replace(/[\s.]+$/u, '')
    .replace(/\s+/gu, '');
  if (key === '') return null;
  const alias = ALIASES[key] ?? ALIASES[key.replace(/\./g, '')];
  if (alias) return alias;
  return /^[A-Z]{3}$/.test(key) ? key : null;
}
