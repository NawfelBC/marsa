// Port names to UN/LOCODE (02 §3.2 step 4): the names and spellings documents use for the ports Gulf
// forwarders see most. Unknown names fall back to their normalised text, so two documents spelling an
// unknown port the same way still match.

const PORTS: Array<{ code: string; names: string[] }> = [
  {
    code: 'AEJEA',
    names: ['jebel ali', 'jabal ali', 'jebel ali port', 'jea', 'dubai jebel ali', 'jebel ali dubai'],
  },
  { code: 'AEKHL', names: ['khalifa', 'khalifa port', 'abu dhabi khalifa'] },
  { code: 'AESHJ', names: ['sharjah', 'port khalid', 'khalid port'] },
  { code: 'AEKLF', names: ['khor fakkan', 'khorfakkan'] },
  { code: 'INMUN', names: ['mundra', 'mundra port'] },
  { code: 'INNSA', names: ['nhava sheva', 'jnpt', 'jawaharlal nehru port', 'navi mumbai'] },
  { code: 'INMAA', names: ['chennai', 'madras'] },
  { code: 'CNNGB', names: ['ningbo', 'ningbo zhoushan', 'beilun'] },
  { code: 'CNTAO', names: ['qingdao', 'tsingtao'] },
  { code: 'CNSHA', names: ['shanghai', 'yangshan'] },
  { code: 'CNSZX', names: ['shenzhen', 'yantian', 'shekou'] },
  { code: 'DEHAM', names: ['hamburg'] },
  { code: 'SAJED', names: ['jeddah', 'jeddah islamic port', 'jiddah'] },
  { code: 'SADMM', names: ['dammam', 'king abdulaziz port'] },
  { code: 'EGPSD', names: ['port said', 'port said east'] },
  { code: 'TRAMR', names: ['ambarli', 'istanbul ambarli'] },
  { code: 'LKCMB', names: ['colombo'] },
  { code: 'OMSLL', names: ['salalah'] },
  { code: 'OMSOH', names: ['sohar'] },
  { code: 'QAHMD', names: ['hamad', 'hamad port', 'doha hamad'] },
  { code: 'SGSIN', names: ['singapore'] },
  { code: 'NLRTM', names: ['rotterdam'] },
  { code: 'BEANR', names: ['antwerp', 'antwerpen'] },
  { code: 'GBFXT', names: ['felixstowe'] },
];

const normalizeName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(port|of|the|harbour|harbor|terminal|container|ct)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The UN/LOCODE of a port name ("Jebel Ali, United Arab Emirates" → "AEJEA"), or null when unknown. */
export function portCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (
    /^[A-Z]{2}[A-Z2-9]{3}$/.test(raw.toUpperCase().replace(/\s/g, '')) &&
    raw.replace(/\s/g, '').length === 5
  ) {
    const code = raw.toUpperCase().replace(/\s/g, '');
    if (PORTS.some((p) => p.code === code)) return code;
  }
  // "Jebel Ali, United Arab Emirates": the city comes first. "Nhava Sheva (JNPT)": either name will do.
  const city = raw.split(',')[0] ?? raw;
  const candidates = new Set(
    [raw, city, city.replace(/\([^)]*\)/g, ''), ...[...city.matchAll(/\(([^)]*)\)/g)].map((m) => m[1] ?? '')]
      .map(normalizeName)
      .filter(Boolean),
  );
  for (const p of PORTS) {
    if (p.names.some((n) => candidates.has(normalizeName(n)))) return p.code;
  }
  return null;
}

/** A comparable key for a port: its UN/LOCODE, or its normalised name when unknown. */
export function portKey(value: string | null | undefined): string | null {
  if (!value) return null;
  return portCode(value) ?? normalizeName(value.split(',')[0] ?? value);
}
