import { describe, expect, it } from 'vitest';
import { selectPartners } from './freight/procurement';
import { parseCovers, parsePartnersCsv, partnerFromTags, partnerTags, validatePartner } from './partners';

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
      },
    });
    if (!r.ok) return;
    const tags = partnerTags(r.value);
    expect(tags).toEqual(['east_africa', 'TZ', 'customs', 'door_delivery', 'preferred']);
    expect(partnerFromTags(tags)).toEqual({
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
    expect(parsePartnersCsv(csv)).toEqual({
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

  it('a file without a name or email column says which columns it needs', () => {
    expect(parsePartnersCsv('city,phone\nX,Y')).toEqual({
      partners: [],
      errors: [{ line: 1, message: 'The first row needs the columns Name, Country and Email' }],
    });
    expect(parsePartnersCsv('')).toEqual({
      partners: [],
      errors: [{ line: 1, message: 'The file is empty' }],
    });
  });
});
