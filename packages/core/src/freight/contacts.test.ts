import { describe, expect, it } from 'vitest';
import {
  cargoTypesOf,
  ContactInput,
  coverageOf,
  coverageText,
  EMPTY_COVERAGE,
  FALLBACK_NOTE,
  laneTagFrom,
  laneTagLabel,
  laneTagsText,
  declinesWork,
  hasContactForLeg,
  hasTags,
  NEEDS_PICK_NOTE,
  NO_CONTACTS_NOTE,
  parseLaneTags,
  routeContacts,
  routeSupplier,
  serviceLegsOf,
  suggestCoverage,
  supplierOfSender,
  type ContactCoverage,
  type RoutableContact,
  type RouteNeed,
} from './contacts';

const contact = (
  id: string,
  coverage: Partial<ContactCoverage> = {},
  over: Partial<RoutableContact> = {},
): RoutableContact => ({
  id,
  name: id,
  email: `${id}@line.example`,
  active: true,
  isDefault: false,
  priority: 1,
  coverage: { ...EMPTY_COVERAGE, ...coverage },
  ...over,
});

// A Jebel Ali → Dammam LCL export, door to door, general cargo.
const need = (over: Partial<RouteNeed> = {}): RouteNeed => ({
  mode: 'sea_lcl',
  leg: 'main',
  origin: { code: 'AEJEA', country: 'AE' },
  destination: { code: 'SADMM', country: 'SA' },
  cargo: ['general'],
  ...over,
});

const ids = (r: ReturnType<typeof routeContacts>) => r.picks.map((p) => p.id);

describe('routing a leg to a contact (B271)', () => {
  it.each<[string, RoutableContact[], Partial<RouteNeed>, string[]]>([
    [
      'the most specific lane wins: port over city over country over region over untagged',
      [
        contact('untagged'),
        contact('region', { lanes: [{ side: 'origin', level: 'region', code: 'gcc' }] }),
        contact('country', { lanes: [{ side: 'origin', level: 'country', code: 'AE' }] }),
        contact('city', { lanes: [{ side: 'origin', level: 'city', code: 'AEDXB' }] }),
        contact('port', { lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }] }),
      ],
      {},
      ['port'],
    ],
    [
      'city: Jebel Ali is in Dubai',
      [
        contact('country', { lanes: [{ side: 'any', level: 'country', code: 'AE' }] }),
        contact('city', { lanes: [{ side: 'any', level: 'city', code: 'AEDXB' }] }),
      ],
      {},
      ['city'],
    ],
    [
      'a tag on the wrong side does not match (an import desk for an export)',
      [
        contact('import', { lanes: [{ side: 'destination', level: 'port', code: 'AEJEA' }] }),
        contact('export', { lanes: [{ side: 'origin', level: 'country', code: 'AE' }] }),
      ],
      {},
      ['export'],
    ],
    [
      'the main leg reads the destination end too',
      [
        contact('ksa', { lanes: [{ side: 'destination', level: 'country', code: 'SA' }] }),
        contact('untagged'),
      ],
      {},
      ['ksa'],
    ],
    [
      'same lane: priority 1 before priority 2',
      [
        contact('second', { lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }] }, { priority: 2 }),
        contact('first', { lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }] }, { priority: 1 }),
      ],
      {},
      ['first'],
    ],
    [
      'lane beats priority: a priority 3 port desk before a priority 1 untagged contact',
      [
        contact('general', {}, { priority: 1 }),
        contact('desk', { lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }] }, { priority: 3 }),
      ],
      {},
      ['desk'],
    ],
    [
      'same lane and priority: the better reply rate, then the faster',
      [
        contact('slow', {}, { stats: { asked: 10, answered: 9, medianReplyHours: 20 } }),
        contact('rare', {}, { stats: { asked: 10, answered: 2, medianReplyHours: 1 } }),
        contact('fast', {}, { stats: { asked: 10, answered: 9, medianReplyHours: 2 } }),
      ],
      {},
      ['fast'],
    ],
    [
      'inactive contacts are never picked, even the best tagged one',
      [
        contact('gone', { lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }] }, { active: false }),
        contact('other'),
      ],
      {},
      ['other'],
    ],
    [
      'a contact without an email is never picked',
      [contact('noemail', {}, { email: null }), contact('other', {}, { priority: 5 })],
      {},
      ['other'],
    ],
    [
      'mode tags: an air desk is not asked for sea',
      [contact('air', { modes: ['air'] }), contact('sea', { modes: ['sea_fcl', 'sea_lcl'] })],
      {},
      ['sea'],
    ],
    [
      'leg tags: a pickup desk is not asked for the main leg',
      [contact('pickup', { legs: ['origin_pickup'] }), contact('main', { legs: ['main'] })],
      {},
      ['main'],
    ],
    [
      'the origin leg: a desk doing pickup and customs before one doing customs only',
      [
        contact('customs', { legs: ['origin_customs'] }),
        contact('both', { legs: ['origin_pickup', 'origin_customs'] }, { priority: 2 }),
      ],
      { leg: 'origin' },
      ['both'],
    ],
    [
      'cargo: a reefer desk for reefer cargo, not the general desk',
      [contact('general', { cargo: ['general'] }), contact('reefer', { cargo: ['reefer'] })],
      { cargo: ['reefer'] },
      ['reefer'],
    ],
    [
      'cargo: a reefer-only desk is not asked for general cargo',
      [contact('reefer', { cargo: ['reefer'] }), contact('general', { cargo: ['general'] })],
      {},
      ['general'],
    ],
    [
      'a pickup leg in the UAE: the local desk, not the KSA desk',
      [
        contact('ksa', {
          legs: ['destination_delivery'],
          lanes: [{ side: 'any', level: 'country', code: 'SA' }],
        }),
        contact('local', {
          legs: ['origin_pickup', 'destination_delivery'],
          lanes: [{ side: 'any', level: 'country', code: 'AE' }],
        }),
      ],
      { leg: 'origin' },
      ['local'],
    ],
    [
      'a delivery leg in KSA does not go to the UAE local desk because the lane starts in the UAE',
      [
        contact('local', {
          legs: ['origin_pickup', 'destination_delivery'],
          lanes: [{ side: 'any', level: 'country', code: 'AE' }],
        }),
        contact('ksa', {
          legs: ['destination_delivery'],
          lanes: [{ side: 'any', level: 'country', code: 'SA' }],
        }),
      ],
      { leg: 'destination_delivery' },
      ['ksa'],
    ],
    [
      'a bundle covers the main leg and the destination legs',
      [
        contact('clearance', { legs: ['destination_customs'] }),
        contact('pickup', { legs: ['origin_pickup'] }),
      ],
      { leg: 'bundle', covers: ['main', 'destination_clearance', 'destination_delivery'] },
      ['clearance'],
    ],
  ])('%s', (_name, contacts, over, expected) => {
    const r = routeContacts(contacts, need(over));
    expect(r.kind).toBe('matched');
    expect(ids(r)).toEqual(expected);
  });

  it.each<[string, RoutableContact[], string[]]>([
    [
      'a desk tagged for the work beats the untagged mailbox, even with a better reply record',
      [
        contact('mailbox', {}, { isDefault: true, stats: { asked: 10, answered: 10, medianReplyHours: 1 } }),
        contact('desk', { modes: ['sea_lcl'], legs: ['main'] }),
      ],
      ['desk'],
    ],
    [
      'two untagged addresses of one company: the default, not whichever row came first',
      [contact('accounts'), contact('rates', {}, { isDefault: true })],
      ['rates'],
    ],
  ])('%s', (_name, contacts, expected) => {
    expect(ids(routeContacts(contacts, need()))).toEqual(expected);
  });

  it('a supplier whose desks all take other cargo or modes does not do this work', () => {
    const line = [contact('general', { cargo: ['general'] }), contact('reefer', { cargo: ['reefer'] })];
    expect(declinesWork(line, need({ cargo: ['dangerous_goods'] }))).toBe(true);
    expect(declinesWork(line, need())).toBe(false);
    expect(declinesWork([...line, contact('any')], need({ cargo: ['dangerous_goods'] }))).toBe(false);
    expect(declinesWork([contact('air', { modes: ['air'] })], need())).toBe(true);
    // Inactive desks do not count; no contacts at all is no answer.
    expect(declinesWork([contact('x', { cargo: ['reefer'] }, { active: false })], need())).toBe(false);
    expect(declinesWork(undefined, need())).toBe(false);
  });

  it('asks the top N when the supplier is set to more than one', () => {
    const contacts = [
      contact('c', { lanes: [{ side: 'origin', level: 'country', code: 'AE' }] }),
      contact('a', { lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }] }),
      contact('b', { lanes: [{ side: 'origin', level: 'city', code: 'AEDXB' }] }),
      contact('d', { modes: ['air'] }),
    ];
    expect(ids(routeContacts(contacts, need(), { top: 2 }))).toEqual(['a', 'b']);
    expect(ids(routeContacts(contacts, need(), { top: 5 }))).toEqual(['a', 'b', 'c']);
    // Out of range is clamped: at least one, at most five.
    expect(ids(routeContacts(contacts, need(), { top: 0 }))).toEqual(['a']);
  });

  it('falls back to the default contact, flagged, when no contact fits the leg', () => {
    const contacts = [
      contact('air', { modes: ['air'] }),
      contact('default', { modes: ['air'], legs: ['origin_pickup'] }, { isDefault: true }),
    ];
    const r = routeContacts(contacts, need());
    expect(r.kind).toBe('fallback');
    expect(ids(r)).toEqual(['default']);
    expect(r.note).toBe(FALLBACK_NOTE);
    expect(r.picks[0]!.reason).toContain('Fallback: no contact tagged for this leg');
  });

  it('needs a human pick when nothing fits and there is no default', () => {
    const r = routeContacts([contact('air', { modes: ['air'] })], need());
    expect(r).toEqual({ kind: 'needs_pick', picks: [], note: NEEDS_PICK_NOTE });
  });

  it('an inactive default is no fallback: a person picks', () => {
    const r = routeContacts(
      [contact('air', { modes: ['air'] }), contact('default', {}, { isDefault: true, active: false })],
      need(),
    );
    expect(r.kind).toBe('needs_pick');
  });

  it('no contacts at all: a person picks', () => {
    expect(routeContacts([], need()).kind).toBe('needs_pick');
  });

  it.each<[string, RoutableContact, Partial<RouteNeed>, string]>([
    [
      'the brief’s example',
      contact('x', {
        modes: ['air'],
        legs: ['origin_pickup'],
        lanes: [{ side: 'origin', level: 'port', code: 'AEDXB' }],
      }),
      { mode: 'air', leg: 'origin', origin: { code: 'AEDXB', country: 'AE' } },
      'Air · Origin pickup only · DXB · priority 1',
    ],
    [
      'a seaport by name',
      contact('x', { legs: ['main'], lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }] }),
      {},
      'Main leg · Jebel Ali · priority 1',
    ],
    [
      'cargo named',
      contact('x', { cargo: ['reefer'] }, { priority: 2 }),
      { cargo: ['reefer'] },
      'Reefer · priority 2',
    ],
    ['no tags', contact('x'), {}, 'No tags: covers every leg · priority 1'],
    [
      'a country and a region',
      contact('x', { lanes: [{ side: 'destination', level: 'country', code: 'SA' }] }),
      {},
      'KSA · priority 1',
    ],
  ])('reason: %s', (_name, c, over, reason) => {
    expect(routeContacts([c], need(over)).picks[0]!.reason).toBe(reason);
  });
});

describe('legs and cargo', () => {
  it.each<[Parameters<typeof serviceLegsOf>, string[]]>([
    [['origin'], ['origin_pickup', 'origin_customs']],
    [['main'], ['main']],
    [['destination_clearance'], ['destination_customs']],
    [['destination_delivery'], ['destination_delivery']],
    [
      ['bundle', ['main', 'destination_clearance']],
      ['main', 'destination_customs'],
    ],
  ])('serviceLegsOf(%j)', (args, legs) => {
    expect(serviceLegsOf(...args)).toEqual(legs);
  });

  it.each<[Record<string, unknown>, string[]]>([
    [{}, ['general']],
    [{ isHazardous: true }, ['dangerous_goods']],
    [{ dg: { unNumber: 'UN1263' } }, ['dangerous_goods']],
    [{ special: { kind: 'dg' } }, ['dangerous_goods']],
    [{ temperatureControlled: true }, ['reefer']],
    [{ special: { kind: 'project' } }, ['out_of_gauge']],
    [{ special: { kind: 'oog' }, temperatureControlled: true }, ['reefer', 'out_of_gauge']],
    [{ unNumber: '  ' }, ['general']],
  ])('cargoTypesOf(%j)', (cargo, types) => {
    expect(cargoTypesOf(cargo)).toEqual(types);
  });
});

describe('lane tags', () => {
  it.each<[Parameters<typeof laneTagFrom>[0], unknown]>([
    [
      { side: 'origin', code: 'AEJEA' },
      { side: 'origin', level: 'port', code: 'AEJEA' },
    ],
    [
      { side: 'origin', code: 'dxb' },
      { side: 'origin', level: 'port', code: 'AEDXB' },
    ],
    [
      { side: 'any', code: 'AE' },
      { side: 'any', level: 'country', code: 'AE' },
    ],
    [
      { side: 'any', code: 'GCC' },
      { side: 'any', level: 'region', code: 'gcc' },
    ],
    [
      { side: 'any', code: 'Middle East' },
      { side: 'any', level: 'region', code: 'middle_east' },
    ],
    [
      { side: 'any', code: 'Jebel Ali', city: true },
      { side: 'any', level: 'city', code: 'AEDXB' },
    ],
    [
      { side: 'any', code: 'Rotterdam' },
      { side: 'any', level: 'port', code: 'NLRTM' },
    ],
    [{ side: 'any', code: 'Atlantis' }, null],
    [{ side: 'any', code: '  ' }, null],
  ])('laneTagFrom(%j)', (input, tag) => {
    expect(laneTagFrom(input)).toEqual(tag);
  });

  it('reads and writes the text form', () => {
    // "Tokyo" is a place, not "to kyo".
    expect(parseLaneTags('Tokyo').tags).toEqual([{ side: 'any', level: 'port', code: 'JPTYO' }]);
    const { tags, unknown } = parseLaneTags('from AEJEA, to KSA\ncity Dubai; gcc, nowhere-land');
    expect(tags).toEqual([
      { side: 'origin', level: 'port', code: 'AEJEA' },
      { side: 'destination', level: 'region', code: 'ksa' },
      { side: 'any', level: 'city', code: 'AEDXB' },
      { side: 'any', level: 'region', code: 'gcc' },
    ]);
    expect(unknown).toEqual(['nowhere-land']);
    expect(parseLaneTags(laneTagsText(tags)).tags).toEqual(tags);
  });

  it('labels in the words of the trade', () => {
    expect(laneTagLabel({ side: 'any', level: 'port', code: 'AEDXB' })).toBe('DXB');
    expect(laneTagLabel({ side: 'any', level: 'port', code: 'AEJEA' })).toBe('Jebel Ali');
    expect(laneTagLabel({ side: 'any', level: 'country', code: 'AE' })).toBe('UAE');
    expect(laneTagLabel({ side: 'any', level: 'country', code: 'DE' })).toBe('Germany');
    expect(laneTagLabel({ side: 'any', level: 'region', code: 'gcc' })).toBe('GCC');
  });
});

describe('stored coverage', () => {
  it('reads what was stored, deduplicated', () => {
    expect(coverageOf({ modes: ['air', 'air'], legs: ['main'], lanes: [], cargo: ['reefer'] })).toEqual({
      modes: ['air'],
      legs: ['main'],
      lanes: [],
      cargo: ['reefer'],
    });
  });

  it.each([null, undefined, 'x', { modes: ['boat'] }, { lanes: [{ side: 'up', level: 'port', code: 'X' }] }])(
    'anything unreadable is no tags (%j)',
    (raw) => {
      expect(coverageOf(raw)).toEqual(EMPTY_COVERAGE);
    },
  );

  it('says it in one line', () => {
    expect(coverageText(EMPTY_COVERAGE)).toBe('Any leg, mode and lane');
    expect(
      coverageText({
        modes: ['sea_fcl'],
        legs: ['main'],
        lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }],
        cargo: ['reefer'],
      }),
    ).toBe('Sea FCL · Main leg · From Jebel Ali · Reefer');
  });
});

describe('suggestions from past emails', () => {
  it('the modes, the main leg and the most quoted ports', () => {
    expect(
      suggestCoverage([
        { mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'NLRTM' },
        { mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'DEHAM' },
        { mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'NLRTM' },
        { mode: 'air', originCode: null, destinationCode: 'NLRTM' },
      ]),
    ).toEqual({
      modes: ['sea_fcl', 'air'],
      legs: ['main'],
      lanes: [
        { side: 'origin', level: 'port', code: 'AEJEA' },
        { side: 'destination', level: 'port', code: 'NLRTM' },
        { side: 'destination', level: 'port', code: 'DEHAM' },
      ],
      cargo: [],
    });
  });

  it('nothing quoted: no suggestion', () => {
    expect(suggestCoverage([])).toBeNull();
  });

  const suppliers = [
    {
      id: 'gs',
      name: 'Gulfstream Line Agencies LLC',
      emails: ['rates@gulfstream.example'],
      emailDomains: [],
    },
    { id: 'cc', name: 'Creek Customs Brokers', emails: [], emailDomains: ['creekcustoms.example'] },
  ];
  it.each<[string, { email: string; signatureCompany: string | null }, string | null]>([
    ['the address on file', { email: 'RATES@gulfstream.example', signatureCompany: null }, 'gs'],
    [
      'the domain of an address on file',
      { email: 'rashid@gulfstream.example', signatureCompany: null },
      'gs',
    ],
    ['a company domain', { email: 'export@creekcustoms.example', signatureCompany: null }, 'cc'],
    [
      'free mail with the company in the signature',
      { email: 'omar.s@gmail.com', signatureCompany: 'Gulfstream Line Agencies' },
      'gs',
    ],
    ['free mail, no signature: no guess', { email: 'omar.s@gmail.com', signatureCompany: null }, null],
    ['free mail, an unknown company', { email: 'x@gmail.com', signatureCompany: 'Unknown Freight' }, null],
    ['a free-mail domain never groups by domain', { email: 'y@gmail.com', signatureCompany: 'ab' }, null],
  ])('supplierOfSender: %s', (_name, sender, id) => {
    expect(supplierOfSender(sender, suppliers)).toBe(id);
  });
});

describe('a supplier’s routing', () => {
  it('no contacts at all: the company address, flagged', () => {
    expect(routeSupplier({ name: 'Old Line', emails: ['rates@old.example'] }, [], need())).toEqual({
      kind: 'fallback',
      picks: [{ id: null, name: 'Old Line', email: 'rates@old.example', reason: NO_CONTACTS_NOTE }],
      note: NO_CONTACTS_NOTE,
    });
  });

  it('no contacts and no address: a person picks', () => {
    expect(routeSupplier({ name: 'Old Line', emails: [] }, undefined, need()).kind).toBe('needs_pick');
  });

  it('its setting asks the top N', () => {
    const contacts = [contact('a'), contact('b', {}, { priority: 2 })];
    expect(
      routeSupplier({ name: 'X', emails: [], contactsPerLeg: 2 }, contacts, need()).picks.map((p) => p.id),
    ).toEqual(['a', 'b']);
  });

  it('a contact set up for the leg: tagged, matching; an untagged contact is not one', () => {
    expect(hasContactForLeg([contact('any')], need())).toBe(false);
    expect(hasContactForLeg([contact('main', { legs: ['main'] })], need())).toBe(true);
    expect(hasContactForLeg([contact('air', { modes: ['air'], legs: ['main'] })], need())).toBe(false);
    expect(
      hasContactForLeg(
        [contact('ksa', { lanes: [{ side: 'destination', level: 'country', code: 'SA' }] })],
        need(),
      ),
    ).toBe(true);
    expect(hasContactForLeg(undefined, need())).toBe(false);
  });
});

describe('a person’s input', () => {
  it('a pasted address with spaces is trimmed and lowercased, not refused', () => {
    const r = ContactInput.safeParse({ name: 'Rashid', email: '  Rashid@Line.example ' });
    expect(r.success && r.data.email).toBe('rashid@line.example');
    expect(ContactInput.safeParse({ name: 'Rashid', email: 'not an email' }).success).toBe(false);
  });
});

describe('the edges', () => {
  it('tags present or not', () => {
    expect(hasTags(EMPTY_COVERAGE)).toBe(false);
    expect(hasTags({ ...EMPTY_COVERAGE, cargo: ['reefer'] })).toBe(true);
  });

  it.each<[string, Parameters<typeof laneTagFrom>[0], unknown]>([
    ['an unknown three-letter code', { side: 'any', code: 'QQQ' }, null],
    [
      'a code-shaped port the table does not list',
      { side: 'origin', code: 'zzabc' },
      { side: 'origin', level: 'port', code: 'ZZABC' },
    ],
    [
      'a known code as a city',
      { side: 'any', code: 'AEDWC', city: true },
      { side: 'any', level: 'city', code: 'AEDXB' },
    ],
    ['nothing a place could be', { side: 'any', code: 'hello world' }, null],
  ])('laneTagFrom: %s', (_name, input, tag) => {
    expect(laneTagFrom(input)).toEqual(tag);
  });

  it('labels and texts for every level and side', () => {
    expect(laneTagLabel({ side: 'any', level: 'city', code: 'AEDXB' })).toBe('Dubai');
    expect(laneTagLabel({ side: 'any', level: 'city', code: 'ZZABC' })).toBe('ZZABC');
    expect(laneTagLabel({ side: 'any', level: 'port', code: 'ZZABC' })).toBe('ZZABC');
    expect(laneTagLabel({ side: 'any', level: 'region', code: 'mars' })).toBe('mars');
    expect(laneTagLabel({ side: 'any', level: 'country', code: 'SA' })).toBe('KSA');
    expect(
      laneTagsText([
        { side: 'destination', level: 'city', code: 'AEDXB' },
        { side: 'any', level: 'region', code: 'gcc' },
      ]),
    ).toBe('to city AEDXB, gcc');
    expect(parseLaneTags('origin AEJEA; destination SA').tags).toEqual([
      { side: 'origin', level: 'port', code: 'AEJEA' },
      { side: 'destination', level: 'country', code: 'SA' },
    ]);
  });

  it('places without a code or a country match only what they can', () => {
    const contacts = [
      contact('city', { lanes: [{ side: 'any', level: 'city', code: 'AEDXB' }] }),
      contact('region', { lanes: [{ side: 'any', level: 'region', code: 'gcc' }] }),
    ];
    const unknown = need({
      origin: { code: null, country: null },
      destination: { code: null, country: null },
    });
    expect(routeContacts(contacts, unknown).kind).toBe('needs_pick');
    // A country read from the code when the country is missing.
    const fromCode = need({
      origin: { code: 'AEJEA', country: null },
      destination: { code: null, country: null },
    });
    expect(ids(routeContacts(contacts, fromCode))).toEqual(['city']);
  });

  it('a bundle without its legs, and cargo kinds by name', () => {
    expect(serviceLegsOf('bundle')).toEqual([]);
    expect(cargoTypesOf({ special: { kind: 'project' }, isHazardous: true })).toEqual([
      'dangerous_goods',
      'out_of_gauge',
    ]);
    expect(cargoTypesOf({ special: { kind: 7 } })).toEqual(['general']);
  });

  it('reasons for general cargo and for a lane matched on both ends', () => {
    const c = contact('x', {
      cargo: ['general'],
      lanes: [
        { side: 'origin', level: 'country', code: 'AE' },
        { side: 'destination', level: 'country', code: 'SA' },
      ],
    });
    expect(routeContacts([c], need()).picks[0]!.reason).toBe('UAE · General cargo · priority 1');
  });

  it('suggestions skip unknown ports; senders by a domain only in their addresses', () => {
    expect(suggestCoverage([{ mode: 'road', originCode: null, destinationCode: null }])).toEqual({
      modes: ['road'],
      legs: ['main'],
      lanes: [],
      cargo: [],
    });
    expect(
      supplierOfSender({ email: 'x@line.example', signatureCompany: null }, [
        { id: 'l', name: 'Line', emails: ['rates@line.example'], emailDomains: [] },
      ]),
    ).toBe('l');
    expect(supplierOfSender({ email: 'nodomain', signatureCompany: null }, [])).toBeNull();
  });

  it('a person’s input: empty optional fields are nothing, priority read from text', () => {
    const r = ContactInput.safeParse({
      name: 'Rashid',
      email: 'r@line.example',
      phone: '  ',
      roleTitle: ' Export desk ',
      notes: '',
      priority: '2',
    });
    expect(r.success && r.data).toMatchObject({
      phone: null,
      roleTitle: 'Export desk',
      notes: null,
      priority: 2,
    });
    expect(ContactInput.safeParse({ name: 'R', email: 'r@x.example', priority: 0 }).success).toBe(false);
    expect(ContactInput.safeParse({ name: ' ', email: 'r@x.example' }).success).toBe(false);
  });
});
