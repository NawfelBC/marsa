import { describe, expect, it } from 'vitest';
import {
  documentDeadline,
  documentCounts,
  grossMarginPercent,
  documentOrder,
  documentTitle,
  equipmentLabel,
  formatContainerNumber,
  journeySteps,
  keyDate,
  modeLabel,
  needsAttention,
  neededFor,
  routeLabel,
  shipmentState,
  type JourneyInput,
  type KeyDateInput,
  requirementLine,
  type RequirementLike,
  type ShipmentStateInput,
} from './shipments';
import { zonedTime } from './time';

const TZ = 'Asia/Dubai';
const now = zonedTime('2026-10-27', '09:46', TZ);
const d = (date: string, time = '12:00') => zonedTime(date, time, TZ);

describe('labels', () => {
  it.each([
    ['sea_fcl', [{ type: '40HC' }], null, 'Sea · FCL', 'Sea FCL', 'Sea'],
    ['sea_lcl', [], null, 'Sea · LCL', 'Sea LCL', 'LCL'],
    ['sea_fcl', [{ type: '40RF' }], null, 'Sea · Reefer', 'Sea Reefer', 'Reefer'],
    ['sea_fcl', [], 'breakbulk', 'Sea · Breakbulk', 'Sea Breakbulk', 'Breakbulk'],
    ['air', [], null, 'Air', 'Air', 'Air'],
    ['road', [], null, 'Road', 'Road', 'Road'],
  ] as const)('%s %j %s → %s', (mode, containers, packageType, full, compact, short) => {
    expect(modeLabel(mode, [...containers], packageType)).toBe(full);
    expect(modeLabel(mode, [...containers], packageType, 'compact')).toBe(compact);
    expect(modeLabel(mode, [...containers], packageType, 'short')).toBe(short);
  });

  it('describes equipment and containers', () => {
    expect(equipmentLabel([{ type: '40HC' }])).toBe('1 × 40ft high cube');
    expect(equipmentLabel([{ type: '40HC' }, { type: '40HC' }, { type: '20GP' }])).toBe('2 × 40HC, 1 × 20GP');
    expect(equipmentLabel([{ type: 'XX' }])).toBe('1 × XX');
    expect(equipmentLabel([])).toBeNull();
    expect(formatContainerNumber('mscu6612083')).toBe('MSCU 6612083');
    expect(formatContainerNumber('ABC')).toBe('ABC');
    expect(routeLabel('Ningbo', 'Jebel Ali')).toBe('Ningbo → Jebel Ali');
    expect(routeLabel(null, null)).toBe('? → ?');
    expect(neededFor('customs')).toBe('needed for customs');
  });
});

describe('keyDate', () => {
  const base: KeyDateInput = {
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'in_transit',
    etd: d('2026-10-12'),
    eta: d('2026-10-29', '06:00'),
    atd: d('2026-10-12'),
    ata: null,
    readyAt: null,
    currentLocation: null,
  };

  it('uses ETA for imports, ETD for exports not yet departed, ready for quotes, location for road', () => {
    expect(keyDate(base, TZ)).toMatchObject({ kind: 'eta', label: 'ETA 29 Oct', phrase: 'Arrives 29 Oct' });
    expect(
      keyDate({ ...base, direction: 'export', stage: 'booked', atd: null, etd: d('2026-10-30') }, TZ),
    ).toMatchObject({
      label: 'ETD 30 Oct',
      phrase: 'Sails 30 Oct',
    });
    expect(
      keyDate({ ...base, mode: 'air', direction: 'export', stage: 'booked', etd: d('2026-10-28') }, TZ)
        .phrase,
    ).toBe('Departs 28 Oct');
    expect(keyDate({ ...base, mode: 'air', stage: 'quoted', readyAt: d('2026-10-29') }, TZ)).toMatchObject({
      kind: 'ready',
      label: 'Ready 29 Oct',
    });
    expect(
      keyDate({ ...base, mode: 'road', stage: 'customs', currentLocation: 'Batha border' }, TZ).kind,
    ).toBe('location');
    expect(keyDate({ ...base, mode: 'road', currentLocation: 'Batha border' }, TZ)).toMatchObject({
      kind: 'location',
      label: 'Batha border',
      phrase: 'At Batha border',
      at: null,
    });
    expect(keyDate({ ...base, eta: null, ata: null }, TZ).label).toBe('ETD 12 Oct');
    expect(keyDate({ ...base, eta: null, ata: null, etd: null }, TZ).kind).toBe('none');
  });
});

const req = (over: Partial<RequirementLike>): RequirementLike => ({
  docType: 'packing_list',
  label: 'Packing list',
  status: 'received',
  requiredForStage: 'customs',
  dueAt: null,
  lastChasedAt: null,
  ...over,
});

describe('shipmentState (09 §1.5 page 1)', () => {
  const base: ShipmentStateInput = {
    stage: 'in_transit',
    statusFlag: 'ok',
    requirements: [req({})],
    openMismatches: [],
    pendingApprovals: [],
    ata: null,
    now,
  };

  it('KCS-10318: overdue commercial invoice on a blocked shipment', () => {
    const s = shipmentState(
      {
        ...base,
        statusFlag: 'blocked',
        requirements: [
          req({
            docType: 'commercial_invoice',
            label: 'Commercial invoice',
            status: 'missing',
            dueAt: d('2026-10-26', '06:00'),
          }),
        ],
        pendingApprovals: [{ kind: 'send_chase', crewRoleKey: 'shipment_controller' }],
      },
      TZ,
    );
    expect(s).toEqual({
      label: 'Invoice missing',
      needs: 'Commercial invoice missing',
      short: 'Missing doc',
      tone: 'crit',
      handledBy: 'shipment_controller',
      urgency: 1,
    });
    expect(needsAttention(s)).toBe(true);
  });

  it('KCS-10342: failed weight check; KCS-10349: low-severity carton warning', () => {
    const fail = shipmentState(
      {
        ...base,
        statusFlag: 'attention',
        openMismatches: [{ result: 'fail', field: 'gross_weight', docType: 'bill_of_lading' }],
      },
      TZ,
    );
    expect(fail).toMatchObject({
      label: 'Mismatch',
      needs: 'Weight mismatch on B/L',
      urgency: 2,
      handledBy: 'documentation_officer',
    });
    const warn = shipmentState(
      {
        ...base,
        statusFlag: 'attention',
        openMismatches: [{ result: 'warn', field: 'packages', docType: 'commercial_invoice' }],
      },
      TZ,
    );
    expect(warn).toMatchObject({ label: 'Mismatch', needs: 'Carton mismatch on Invoice', urgency: 5 });
    expect(needsAttention(warn)).toBe(false);
    const unknown = shipmentState(
      { ...base, openMismatches: [{ result: 'warn', field: 'odd', docType: null }] },
      TZ,
    );
    expect(unknown.needs).toBe('Value mismatch on documents');
    expect(unknown.short).toBe('Mismatch');
    const noField = shipmentState(
      { ...base, openMismatches: [{ result: 'warn', field: null, docType: 'tender' }] },
      TZ,
    );
    expect(noField.needs).toBe('Value mismatch on documents');
    expect(noField.short).toBe('Mismatch');
  });

  it('free time (FEATURES-WOW §6, B180): two days left is coming up, one day needs attention, the last free day is as urgent as a blocker', () => {
    const two = shipmentState({ ...base, freeTime: { daysLeft: 2, container: 'MSCU6612083' } }, TZ);
    expect(two).toMatchObject({ label: '2 days free', tone: 'warn', urgency: 5, short: 'Free time' });
    expect(needsAttention(two)).toBe(false);
    const one = shipmentState({ ...base, freeTime: { daysLeft: 1, container: 'MSCU6612083' } }, TZ);
    expect(one).toMatchObject({ label: '1 day free', urgency: 4 });
    expect(needsAttention(one)).toBe(true);
    // A flagged shipment keeps its attention; the free-time chip does not hide it.
    expect(
      shipmentState({ ...base, statusFlag: 'attention', freeTime: { daysLeft: 3, container: 'X' } }, TZ)
        .urgency,
    ).toBe(4);
    expect(shipmentState({ ...base, freeTime: { daysLeft: 0, container: 'X' } }, TZ)).toMatchObject({
      label: 'Last free day',
      tone: 'crit',
      urgency: 1,
    });
    expect(shipmentState({ ...base, freeTime: { daysLeft: -3, container: 'X' } }, TZ).label).toBe(
      '3 days over free time',
    );
    expect(needsAttention(shipmentState({ ...base, freeTime: null }, TZ))).toBe(false);
  });

  it('KCS-10377: a quote awaiting approval', () => {
    expect(
      shipmentState(
        {
          ...base,
          stage: 'quoted',
          pendingApprovals: [{ kind: 'send_quote', crewRoleKey: 'pricing_officer' }],
        },
        TZ,
      ),
    ).toMatchObject({
      label: 'Quote awaiting approval',
      tone: 'accent',
      handledBy: 'pricing_officer',
      urgency: 3,
    });
  });

  it('KCS-10291: customs papers requested; other missing papers', () => {
    const missing = req({
      docType: 'export_declaration',
      label: 'Export declaration',
      status: 'missing',
      dueAt: d('2026-10-25'),
    });
    // Papers not due yet are not the reason; the flag alone keeps it in "needs attention".
    expect(
      shipmentState(
        { ...base, statusFlag: 'attention', requirements: [{ ...missing, dueAt: d('2026-11-05') }] },
        TZ,
      ).urgency,
    ).toBe(4);
    expect(shipmentState({ ...base, statusFlag: 'attention', requirements: [missing] }, TZ)).toMatchObject({
      label: 'Customs papers',
      needs: 'Customs papers requested',
      urgency: 4,
    });
    const other = req({
      docType: 'packing_list',
      status: 'missing',
      requiredForStage: 'documents_pending',
      dueAt: d('2026-10-25'),
    });
    expect(shipmentState({ ...base, statusFlag: 'attention', requirements: [other] }, TZ).label).toBe(
      'Documents missing',
    );
  });

  it('page 1 labels without issues', () => {
    expect(shipmentState(base, TZ)).toMatchObject({ label: 'On track', tone: 'ok', urgency: null });
    expect(shipmentState({ ...base, stage: 'booked' }, TZ).label).toBe('Booking confirmed');
    expect(shipmentState({ ...base, stage: 'quoted' }, TZ).label).toBe('Quote sent');
    expect(shipmentState({ ...base, stage: 'delivered', ata: d('2026-10-27', '08:00') }, TZ).label).toBe(
      'Delivered today',
    );
    expect(shipmentState({ ...base, stage: 'delivered', ata: d('2026-10-20') }, TZ).label).toBe('Delivered');
    expect(
      shipmentState(
        {
          ...base,
          stage: 'booked',
          requirements: [req({ status: 'missing', lastChasedAt: d('2026-10-26'), dueAt: d('2026-11-01') })],
        },
        TZ,
      ),
    ).toMatchObject({ label: 'Waiting for shipper', handledBy: 'shipment_controller' });
    // A blocked flag without an overdue document still needs attention.
    expect(shipmentState({ ...base, statusFlag: 'blocked', requirements: [] }, TZ).label).toBe(
      'Needs attention',
    );
  });

  it('counts received of required documents, ignoring waived ones', () => {
    expect(
      documentCounts([
        { status: 'received' },
        { status: 'verified' },
        { status: 'missing' },
        { status: 'waived' },
      ]),
    ).toEqual({
      received: 2,
      required: 3,
    });
  });
});

describe('journeySteps (KCS-10318 tracker)', () => {
  const input: JourneyInput = {
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'in_transit',
    bookedAt: d('2026-10-02', '10:00'),
    atd: d('2026-10-12', '18:00'),
    etd: d('2026-10-12', '18:00'),
    eta: d('2026-10-29', '06:00'),
    ata: null,
    originName: 'Ningbo',
    destinationName: 'Jebel Ali',
    carrierName: 'MSC',
    deliveryPlace: 'Al Quoz warehouse',
    currentLocation: null,
    requirements: [
      req({
        docType: 'commercial_invoice',
        label: 'Commercial invoice',
        status: 'missing',
        requiredForStage: 'customs',
      }),
    ],
    now,
  };

  it('matches the mockup steps, captions and states', () => {
    const steps = journeySteps(input, TZ);
    expect(steps.map((s) => [s.label, s.detail, s.state])).toEqual([
      ['Booked', '2 Oct', 'done'],
      ['Loaded, Ningbo', '12 Oct', 'done'],
      ['At sea', 'MSC vessel, on time', 'current'],
      ['Arrives Jebel Ali', '29 Oct', 'upcoming'],
      ['Customs cleared', 'needs invoice', 'upcoming'],
      ['Delivered', 'Al Quoz warehouse', 'upcoming'],
    ]);
    expect(steps[2]!.shortDetail).toBe('on time');
    expect(steps[4]!.blocked).toBe(true);
  });

  it('covers air, road and early stages', () => {
    const awb = journeySteps(
      {
        ...input,
        requirements: [
          req({ docType: 'air_waybill', label: 'AWB', status: 'missing', requiredForStage: 'arrived' }),
        ],
      },
      TZ,
    );
    expect(awb[4]!.detail).toBe('needs AWB');
    const air = journeySteps(
      { ...input, mode: 'air', carrierName: null, eta: d('2026-10-20'), requirements: [] },
      TZ,
    );
    expect(air[1]!.label).toBe('Departed, Ningbo');
    expect(air[2]!.label).toBe('In flight');
    expect(air[2]!.detail).toBeNull();
    const road = journeySteps({ ...input, mode: 'road', currentLocation: 'Batha border' }, TZ);
    expect(road[2]).toMatchObject({ label: 'On the road', detail: 'at Batha border' });
    expect(journeySteps({ ...input, mode: 'road' }, TZ)[2]!.detail).toBe('on the road');
    const booked = journeySteps(
      { ...input, stage: 'booked', atd: null, originName: null, destinationName: null },
      TZ,
    );
    expect(booked[0]!.state).toBe('current');
    expect(booked[1]!.label).toBe('Loaded, origin');
    expect(journeySteps({ ...input, stage: 'booked' }, TZ)[1]!.state).toBe('current');
  });
});

describe('requirementLine (KCS-10318 documents)', () => {
  const doc = (
    extracted: Record<string, unknown> | null,
    receivedAt = d('2026-10-14'),
    fromName: string | null = null,
  ) => ({
    status: 'verified' as const,
    extracted,
    receivedAt,
    fromName,
  });

  it('describes checked, received, missing, pending and waived rows', () => {
    expect(
      requirementLine(
        req({ status: 'verified' }),
        doc({ packages: 1240, packageUnit: 'cartons', grossWeightKg: 18900 }),
        now,
        TZ,
      ),
    ).toEqual({ text: 'Checked · 1,240 cartons, 18,900 kg', tone: 'ok', state: 'checked' });
    expect(
      requirementLine(
        req({ docType: 'certificate_of_origin', status: 'verified' }),
        doc({ originCountryName: 'China' }),
        now,
        TZ,
      ).text,
    ).toBe('Checked · China origin');
    expect(
      requirementLine(
        req({ docType: 'bill_of_lading', status: 'verified' }),
        doc({ bookingMatched: true }),
        now,
        TZ,
      ).text,
    ).toBe('Checked · matches booking');
    expect(
      requirementLine(req({ docType: 'insurance_certificate', status: 'verified' }), doc(null), now, TZ).text,
    ).toBe('Checked');
    expect(
      requirementLine(
        req({ docType: 'arrival_notice', status: 'received' }),
        doc({}, d('2026-10-27', '08:12'), 'MSC'),
        now,
        TZ,
      ).text,
    ).toBe('Received from MSC · today 08:12');
    expect(requirementLine(req({ status: 'received' }), doc({}, d('2026-10-14')), now, TZ).text).toBe(
      'Received · 14 Oct',
    );
    expect(requirementLine(req({ status: 'received' }), null, now, TZ).text).toBe('Received');
    expect(
      requirementLine(
        req({ status: 'missing', dueAt: d('2026-10-26', '06:00'), requiredForStage: 'customs' }),
        null,
        now,
        TZ,
      ),
    ).toEqual({ text: 'Missing · needed for customs', tone: 'crit', state: 'missing' });
    expect(requirementLine(req({ status: 'missing', dueAt: null }), null, now, TZ)).toMatchObject({
      text: 'Not due yet · needed for customs',
      state: 'pending',
    });
    expect(requirementLine(req({ status: 'waived' }), null, now, TZ).state).toBe('waived');
    expect(requirementLine(req({ status: 'verified' }), doc({ packages: 'x' }), now, TZ).text).toBe(
      'Checked',
    );
  });
});

describe('document titles and order', () => {
  it('uses short titles and keeps transport documents first', () => {
    expect(documentTitle('bill_of_lading', null, 'B/L copy (or telex release / sea waybill)')).toBe(
      'Bill of Lading',
    );
    expect(documentTitle('bill_of_lading', true, 'Draft B/L (approved)')).toBe('Draft B/L');
    expect(documentTitle('tender', null, 'Tender')).toBe('Tender');
    const sorted = (['arrival_notice', 'commercial_invoice', 'bill_of_lading', 'tender'] as const)
      .slice()
      .sort((a, b) => documentOrder(a) - documentOrder(b));
    expect(sorted).toEqual(['bill_of_lading', 'commercial_invoice', 'arrival_notice', 'tender']);
    expect(documentOrder('bill_of_lading', true)).toBeLessThan(documentOrder('bill_of_lading', false));
  });
});

describe('shipmentState edge cases (M2 review)', () => {
  const base: ShipmentStateInput = {
    stage: 'in_transit',
    statusFlag: 'ok',
    requirements: [],
    openMismatches: [],
    pendingApprovals: [],
    ata: null,
    now,
  };
  const ci = req({
    docType: 'commercial_invoice',
    label: 'Commercial invoice',
    status: 'missing',
    dueAt: d('2026-10-26'),
  });
  const dO = req({ docType: 'delivery_order', label: 'Delivery order', status: 'missing', dueAt: null });

  it('keeps a pending approval on a blocked shipment whose papers are not due yet', () => {
    const s = shipmentState(
      {
        ...base,
        statusFlag: 'blocked',
        requirements: [{ ...ci, dueAt: d('2026-11-05') }],
        pendingApprovals: [{ kind: 'send_chase', crewRoleKey: 'shipment_controller' }],
      },
      TZ,
    );
    expect(s).toMatchObject({ label: 'Chase awaiting approval', urgency: 3 });
  });

  it('keeps a flagged shipment with nothing else in "needs attention"', () => {
    expect(shipmentState({ ...base, statusFlag: 'attention' }, TZ)).toMatchObject({
      label: 'Needs attention',
      tone: 'warn',
      urgency: 4,
    });
    expect(shipmentState({ ...base, statusFlag: 'blocked' }, TZ)).toMatchObject({ tone: 'crit', urgency: 4 });
  });

  it('shows overdue paperwork on an unflagged shipment without making it urgent', () => {
    expect(shipmentState({ ...base, requirements: [ci] }, TZ)).toMatchObject({
      label: 'Invoice overdue',
      urgency: 5,
    });
  });

  it('does not depend on the order requirements arrive in', () => {
    const one = shipmentState({ ...base, statusFlag: 'blocked', requirements: [dO, ci] }, TZ);
    const two = shipmentState({ ...base, statusFlag: 'blocked', requirements: [ci, dO] }, TZ);
    expect(one).toEqual(two);
    const journey = (reqs: RequirementLike[]) =>
      journeySteps(
        {
          mode: 'sea_fcl',
          direction: 'import',
          stage: 'in_transit',
          bookedAt: null,
          atd: null,
          etd: null,
          eta: null,
          ata: null,
          originName: 'A',
          destinationName: 'B',
          carrierName: null,
          deliveryPlace: null,
          currentLocation: null,
          requirements: reqs.map((r) => ({ ...r, requiredForStage: 'customs' as const })),
          now,
        },
        TZ,
      )[4]!.detail;
    expect(journey([dO, ci])).toBe('needs invoice');
    expect(journey([ci, dO])).toBe('needs invoice');
  });

  it('computes the gross margin on revenue', () => {
    expect(grossMarginPercent(1_425_000, 1_198_000)).toBe(15.9);
    expect(grossMarginPercent(0, 100)).toBeNull();
    expect(grossMarginPercent(1000, 1100)).toBe(-10);
  });
});

describe('documentDeadline', () => {
  const now = new Date('2026-10-27T05:46:00Z');
  it('the next of departure and arrival, with its word and the 48-hour block', () => {
    expect(
      documentDeadline({ mode: 'sea_fcl', etd: new Date('2026-10-30T14:00:00Z'), eta: null }, now),
    ).toMatchObject({
      event: 'sailing',
      blocking: false,
    });
    expect(
      documentDeadline({ mode: 'air', etd: new Date('2026-10-28T10:00:00Z'), eta: null }, now),
    ).toMatchObject({
      event: 'departure',
      blocking: true,
    });
    expect(
      documentDeadline(
        { mode: 'road', etd: new Date('2026-10-20T00:00:00Z'), eta: new Date('2026-11-02T00:00:00Z') },
        now,
      ),
    ).toMatchObject({ event: 'arrival', blocking: false });
    expect(documentDeadline({ mode: 'sea_fcl', etd: null, eta: null }, now)).toBeNull();
  });
});
