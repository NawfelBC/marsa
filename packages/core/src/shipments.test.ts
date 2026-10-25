import { describe, expect, it } from 'vitest';
import {
  documentCounts,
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
    const noField = shipmentState(
      { ...base, openMismatches: [{ result: 'warn', field: null, docType: 'tender' }] },
      TZ,
    );
    expect(noField.needs).toBe('Value mismatch on documents');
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
    const missing = req({ docType: 'export_declaration', label: 'Export declaration', status: 'missing' });
    expect(shipmentState({ ...base, statusFlag: 'attention', requirements: [missing] }, TZ)).toMatchObject({
      label: 'Customs papers',
      needs: 'Customs papers requested',
      urgency: 4,
    });
    const other = req({ docType: 'packing_list', status: 'missing', requiredForStage: 'documents_pending' });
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
    // A blocked flag without an overdue document falls through to the next rule.
    expect(shipmentState({ ...base, statusFlag: 'blocked', requirements: [] }, TZ).label).toBe('On track');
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
