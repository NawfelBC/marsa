import { describe, expect, it } from 'vitest';
import { selectPartners } from './freight/procurement';
import {
  countryCode,
  coverLabel,
  parseCovers,
  parsePartnersCsv,
  partnerFromTags,
  supplierTypeFrom,
  partnerTags,
  validatePartner,
} from './partners';

// B232: the partner list the Procurement Officer asks (02 §3.7 step 1), entered by a person or imported
// from a spreadsheet. A partner is stored as an organisation of kind `partner_agent`: what it covers,
// what it does and the preferred flag are its tags, the form `selectPartners` reads.

const valid = {
  name: 'Nairobi Freight Partners',
  country: 'ke',
  covers: 'East Africa, TZ',
  services: ['customs', 'door_delivery'],
  emails: 'rates@nfp.example; ops@nfp.example',
  preferred: true,
  language: 'en',
};

describe('parseCovers', () => {
  it.each([
    ['TZ, ug', ['TZ', 'UG']],
    ['East Africa', ['east_africa']],
    ['gcc; KSA | india', ['gcc', 'ksa', 'india']],
    ['Kenya / Tanzania', ['KE', 'TZ']],
    ['', []],
    ['TZ, TZ, tz', ['TZ']],
  ])('“%s”', (text, covers) => {
    expect(parseCovers(text)).toEqual({ ok: true, value: covers });
  });

  it('an unknown place is named, not dropped', () => {
    expect(parseCovers('TZ, Narnia, QQ')).toEqual({
      ok: false,
      error: 'Unknown country or region: Narnia, QQ',
    });
  });
});

describe('validatePartner', () => {
  it('a complete partner: tags in the form selectPartners reads', () => {
    const r = validatePartner(valid);
    expect(r).toEqual({
      ok: true,
      value: {
        name: 'Nairobi Freight Partners',
        country: 'KE',
        covers: ['east_africa', 'TZ'],
        services: ['customs', 'door_delivery'],
        emails: ['rates@nfp.example', 'ops@nfp.example'],
        preferred: true,
        language: 'en',
        type: 'agent',
      },
    });
    if (!r.ok) return;
    const tags = partnerTags(r.value);
    expect(tags).toEqual(['east_africa', 'TZ', 'customs', 'door_delivery', 'preferred']);
    expect(partnerFromTags(tags)).toEqual({
      type: 'agent',
      covers: ['east_africa', 'TZ'],
      services: ['customs', 'door_delivery'],
      preferred: true,
    });
    // The Procurement Officer finds it for a door delivery to Tanzania (02 §3.7 step 1).
    const picked = selectPartners(
      [
        {
          id: 'p1',
          name: r.value.name,
          country: r.value.country,
          tags,
          responseRate: null,
          medianReplyHours: null,
          winShare: null,
          preferred: tags.includes('preferred'),
        },
      ],
      'TZ',
      4,
      ['customs', 'door_delivery'],
    );
    expect(picked.partners.map((p) => p.id)).toEqual(['p1']);
  });

  it('what is wrong, field by field', () => {
    expect(
      validatePartner({
        name: ' ',
        country: 'Atlantis',
        covers: 'Narnia',
        services: ['flying'],
        emails: 'not-an-email',
        preferred: false,
        language: 'fr',
      }),
    ).toEqual({
      ok: false,
      errors: {
        name: 'Give the partner’s name',
        country: 'A country, like KE or Kenya',
        covers: 'Unknown country or region: Narnia',
        services: 'Unknown service: flying',
        emails: 'Not an email address: not-an-email',
        language: 'English or Arabic',
      },
    });
    expect(validatePartner({ ...valid, emails: '' })).toMatchObject({
      ok: false,
      errors: { emails: 'At least one email: the rate requests go there' },
    });
  });

  it('a country name is read as its code; no services means a general agent', () => {
    expect(validatePartner({ ...valid, country: 'Kenya', services: [], preferred: false })).toMatchObject({
      ok: true,
      value: { country: 'KE', services: [], preferred: false },
    });
  });
});

describe('parsePartnersCsv', () => {
  it('reads the usual headers, quoted cells and Excel’s semicolons', () => {
    const csv = [
      'Partner name;Country;Covers;Services;Email;Preferred',
      'Nairobi Freight Partners;KE;"East Africa, TZ";customs, door delivery;rates@nfp.example;yes',
      '"Sino Bridge Logistics";China;;;"quotes@sinobridge.example, ops@sinobridge.example";no',
      '',
    ].join('\r\n');
    expect(parsePartnersCsv(csv)).toMatchObject({
      partners: [
        {
          name: 'Nairobi Freight Partners',
          country: 'KE',
          covers: ['east_africa', 'TZ'],
          services: ['customs', 'door_delivery'],
          emails: ['rates@nfp.example'],
          preferred: true,
          language: 'en',
        },
        {
          name: 'Sino Bridge Logistics',
          country: 'CN',
          covers: [],
          services: [],
          emails: ['quotes@sinobridge.example', 'ops@sinobridge.example'],
          preferred: false,
          language: 'en',
        },
      ],
      errors: [],
    });
  });

  it('a bad row is reported with its line and the rest are kept; a name twice is kept once', () => {
    const csv = [
      'name,country,emails,services,language',
      'Gulf Agent,SA,agent@gulf.example,trucking,ar',
      'No Email Co,OM,,,',
      'Gulf Agent,SA,other@gulf.example,,',
    ].join('\n');
    const r = parsePartnersCsv(csv);
    expect(r.partners.map((p) => [p.name, p.services, p.language])).toEqual([
      ['Gulf Agent', ['trucking'], 'ar'],
    ]);
    expect(r.errors).toEqual([
      { line: 3, message: 'No Email Co: At least one email: the rate requests go there' },
      { line: 4, message: 'Gulf Agent: already on line 2' },
    ]);
  });

  it('Excel’s “CSV UTF-8” starts with a byte-order mark: the first header is still read', () => {
    const r = parsePartnersCsv('\uFEFFName,Country,Email\nGulf Agent,SA,agent@gulf.example');
    expect(r.partners.map((p) => p.name)).toEqual(['Gulf Agent']);
    expect(r.errors).toEqual([]);
  });

  it('a file without a name or email column says which columns it needs', () => {
    expect(parsePartnersCsv('city,phone\nX,Y')).toMatchObject({
      partners: [],
      errors: [{ line: 1, message: 'The first row needs the columns Name, Country and Email' }],
    });
    expect(parsePartnersCsv('')).toMatchObject({
      partners: [],
      errors: [{ line: 1, message: 'The file is empty' }],
    });
  });
});

// Review of B232: names and codes resolve to current ISO codes only, the ones the locode table and the
// Procurement Officer's selection use; a retired code ("FX" France, "SU" Soviet Union) never comes out.
describe('countryCode (review fixes)', () => {
  it.each([
    ['France', 'FR'],
    ['United Kingdom', 'GB'],
    ['UK', 'GB'],
    ['uk', 'GB'],
    ['Great Britain', 'GB'],
    ['Russia', 'RU'],
    ['Serbia', 'RS'],
    ['Benin', 'BJ'],
    ['Burkina Faso', 'BF'],
    ['Congo - Kinshasa', 'CD'],
    ['USA', 'US'],
    ['South Korea', 'KR'],
    ['Hong Kong', 'HK'],
    ['Ivory Coast', 'CI'],
    ['Czech Republic', 'CZ'],
  ])('%s → %s', (text, code) => {
    expect(countryCode(text)).toBe(code);
  });

  it.each(['FX', 'SU', 'EU', 'UN', 'EZ', 'QO', 'YU', 'ZR', 'TP', 'Atlantis'])(
    '%s is not a country',
    (text) => {
      expect(countryCode(text)).toBeNull();
    },
  );

  it('every country shown on the page reads back as the same code (an edit never changes it)', () => {
    const display = new Intl.DisplayNames(['en'], { type: 'region' });
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        if (countryCode(code) === code) expect(countryCode(coverLabel(code)), display.of(code)).toBe(code);
      }
  });

  it('a partner in France covering the United Kingdom is picked for Paris and London', () => {
    const r = validatePartner({ ...valid, country: 'France', covers: 'United Kingdom' });
    if (!r.ok) throw new Error('refused');
    expect(r.value).toMatchObject({ country: 'FR', covers: ['GB'] });
    const candidate = {
      id: 'fr',
      name: 'Paris Agent',
      country: r.value.country,
      tags: partnerTags(r.value),
      responseRate: null,
      medianReplyHours: null,
      winShare: null,
      preferred: false,
    };
    const other = { ...candidate, id: 'fr2' };
    expect(selectPartners([candidate, other], 'FR', 4).partners).toHaveLength(2);
    expect(selectPartners([candidate, other], 'GB', 4).partners).toHaveLength(2);
  });
});

describe('parsePartnersCsv (review fixes)', () => {
  it('blank lines before the header: the header is still the header, lines as the sheet shows them', () => {
    const r = parsePartnersCsv('\n\nName,Country,Email\nGulf Agent,SA,agent@gulf.example\nBad,,x@y.example');
    expect(r.partners.map((p) => p.name)).toEqual(['Gulf Agent']);
    expect(r.errors).toEqual([{ line: 5, message: 'Bad: A country, like KE or Kenya' }]);
  });

  it('"Name <address>" emails are read as the address', () => {
    const r = parsePartnersCsv(
      'Name,Country,Email\nGulf Agent,SA,"Rates Desk <rates@gulf.example>; ops@gulf.example"',
    );
    expect(r.partners[0]?.emails).toEqual(['rates@gulf.example', 'ops@gulf.example']);
  });

  it('a file that is not UTF-8 is refused before it garbles Arabic names', () => {
    expect(parsePartnersCsv('Name,Country,Email\n\uFFFD\uFFFD Agent,SA,a@b.example')).toEqual({
      partners: [],
      errors: [{ line: 1, message: 'The file is not UTF-8: in Excel, save it as “CSV UTF-8”' }],
      columns: { covers: false, services: false, preferred: false, language: false, type: false },
    });
  });

  it('names that are the same company (Ltd, LLC) count as one, as in the database', () => {
    const r = parsePartnersCsv('Name,Country,Email\nAcme Ltd,SA,a@acme.example\nAcme LLC,SA,b@acme.example');
    expect(r.partners.map((p) => p.name)).toEqual(['Acme Ltd']);
    expect(r.errors).toEqual([{ line: 3, message: 'Acme LLC: already on line 2' }]);
  });

  it('says which optional columns the file has, so an update keeps the others', () => {
    expect(
      parsePartnersCsv('Name,Country,Email,Preferred\nGulf Agent,SA,a@gulf.example,yes').columns,
    ).toEqual({
      covers: false,
      services: false,
      type: false,
      preferred: true,
      language: false,
    });
  });
});

describe('partners: the remaining edges', () => {
  it('quoted cells with doubled quotes and a line break, and old Mac line ends', () => {
    const csv = 'Name,Country,Email,Covers\r"Agent ""One""",KE,a@one.example,"East Africa,\nTZ"\r';
    const r = parsePartnersCsv(csv);
    expect(r.partners).toMatchObject([{ name: 'Agent "One"', covers: ['east_africa', 'TZ'] }]);
  });

  it.each([
    [
      ['clearance', 'delivery', 'road'],
      ['customs', 'door_delivery', 'trucking'],
    ],
    [
      ['Customs clearance, door to door', 'transport'],
      ['customs', 'door_delivery', 'trucking'],
    ],
    [['door_delivery'], ['door_delivery']],
  ])('services written as people write them: %j', (services, tags) => {
    expect(validatePartner({ ...valid, services })).toMatchObject({ ok: true, value: { services: tags } });
  });

  it('names, emails and languages out of bounds are refused; Arabic by name is Arabic', () => {
    expect(validatePartner({ ...valid, name: 'x'.repeat(161) })).toMatchObject({
      ok: false,
      errors: { name: 'At most 160 characters' },
    });
    expect(
      validatePartner({
        ...valid,
        emails: Array.from({ length: 11 }, (_, i) => `a${i}@x.example`).join(','),
      }),
    ).toMatchObject({ ok: false, errors: { emails: 'At most 10 emails' } });
    expect(validatePartner({ ...valid, language: 'Arabic' })).toMatchObject({
      ok: true,
      value: { language: 'ar' },
    });
    expect(validatePartner({ ...valid, language: '' })).toMatchObject({
      ok: true,
      value: { language: 'en' },
    });
  });

  it('labels: regions by their words, countries by name', () => {
    expect(coverLabel('east_africa')).toBe('East Africa');
    expect(coverLabel('KE')).toBe('Kenya');
  });

  it('a row with no name says so with its line', () => {
    expect(parsePartnersCsv('Name,Country,Email\n,KE,a@b.example').errors).toEqual([
      { line: 2, message: '(no name): Give the partner’s name' },
    ]);
  });
});

describe('supplier type (B251)', () => {
  it.each([
    ['', 'agent'],
    ['NVOCC', 'nvocc'],
    ['Shipping line', 'carrier'],
    ['trucking', 'trucker'],
    ['Airline', 'airline'],
    ['broker', 'customs_broker'],
    ['freight broker', null],
  ])('%j is %s', (text, type) => {
    expect(supplierTypeFrom(text)).toBe(type);
  });

  it('a type is a tag, read back; an agent stores none', () => {
    const r = validatePartner({ ...valid, type: 'NVOCC' });
    expect(r.ok && r.value.type).toBe('nvocc');
    if (!r.ok) return;
    expect(partnerTags(r.value)).toContain('nvocc');
    expect(partnerFromTags(partnerTags(r.value)).type).toBe('nvocc');
    expect(partnerTags({ ...r.value, type: 'agent' })).not.toContain('agent');
  });

  it('an unknown type is refused on the form and in a CSV row', () => {
    expect(validatePartner({ ...valid, type: 'freight broker' })).toMatchObject({
      ok: false,
      errors: { type: expect.any(String) },
    });
    const csv = parsePartnersCsv(
      'Name,Country,Email,Type\nBlue Anchor,AE,rates@ba.example,NVOCC\nOdd,AE,x@odd.example,freight broker\n',
    );
    expect(csv.partners.map((p) => [p.name, p.type])).toEqual([['Blue Anchor', 'nvocc']]);
    expect(csv.errors).toEqual([{ line: 3, message: expect.stringContaining('Odd') }]);
    expect(csv.columns.type).toBe(true);
  });
});
