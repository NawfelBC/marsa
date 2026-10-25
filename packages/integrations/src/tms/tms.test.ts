import { describe, expect, it } from 'vitest';
import { FakeStorage } from '../storage/fake';
import { ExportTmsAdapter, universalShipmentXml } from './export';
import { tmsDeepLink } from './deep-link';
import { MockTmsAdapter } from './mock';
import type { TmsShipment } from './types';

// The TMS adapters (04 §8): the export writes CSV and CargoWise-style XML once per key; the mock keeps jobs.

const s: TmsShipment = {
  ref: 'KCS-10342',
  tmsRef: null,
  mode: 'sea_fcl',
  direction: 'export',
  originCode: 'AEJEA',
  destinationCode: 'INMUN',
  etd: '2026-10-30',
  eta: '2026-11-04',
  customerName: 'Gulf Steel Works LLC',
  containers: [{ number: 'MSKU4821930', type: '40GP' }],
  mblNo: 'MEDU7724519',
  awbNo: null,
};

describe('ExportTmsAdapter', () => {
  it('writes the month’s CSV once per key and a UniversalShipment XML per job', async () => {
    const storage = new FakeStorage();
    const tms = new ExportTmsAdapter(storage, 't1', () => new Date('2026-10-27T00:00:00Z'));
    expect(await tms.upsertShipment(s, 'k1')).toEqual({ ok: true, value: { tmsRef: 'KCS-10342' } });
    await tms.upsertShipment(s, 'k1');
    const csv = new TextDecoder().decode((await storage.get('exports/t1/tms-shipments-2026-10.csv'))!.bytes);
    expect(csv.trim().split('\n')).toHaveLength(2);
    const xml = new TextDecoder().decode((await storage.get('exports/t1/tms-xml/KCS-10342.xml'))!.bytes);
    expect(xml).toContain('<ShipmentReference>KCS-10342</ShipmentReference>');
    expect(xml).toContain('<ContainerNumber>MSKU4821930</ContainerNumber>');
    expect(await tms.listShipments()).toEqual({ ok: true, value: [] });
    await tms.attachDocument('KCS-10342', {
      filename: 'b/l draft.pdf',
      contentType: 'application/pdf',
      bytes: new Uint8Array([1]),
    });
    expect(await storage.get('exports/t1/tms-documents/KCS-10342/b_l_draft.pdf')).not.toBeNull();
    expect(tms.deepLink()).toBeNull();
  });

  it('escapes XML and names air and road modes', () => {
    expect(universalShipmentXml({ ...s, mode: 'air', ref: 'A&B', containers: [] })).toContain(
      '<Code>AIR</Code>',
    );
    expect(universalShipmentXml({ ...s, mode: 'road', ref: 'A&B' })).toContain('A&amp;B');
  });
});

describe('MockTmsAdapter', () => {
  it('keeps one job per shipment and its documents', async () => {
    const tms = new MockTmsAdapter([{ ...s, ref: 'KCS-10318' }]);
    const first = await tms.upsertShipment(s, 'k1');
    const again = await tms.upsertShipment(s, 'k1');
    expect(first).toEqual(again);
    expect((await tms.listShipments()).ok && (await tms.listShipments())).toMatchObject({
      value: expect.arrayContaining([expect.objectContaining({ ref: 'KCS-10318' })]),
    });
    await tms.attachDocument('S00012342', { filename: 'invoice.pdf' });
    expect(tms.attachedTo('S00012342')).toEqual(['invoice.pdf']);
    expect(tms.deepLink()).toBeNull();
  });
});

describe('tmsDeepLink', () => {
  it('fills the template with the encoded reference, https only', () => {
    expect(tmsDeepLink({ deepLinkTemplate: 'https://tms.example.com/jobs/{ref}' }, 'KCS 10342')).toBe(
      'https://tms.example.com/jobs/KCS%2010342',
    );
    expect(tmsDeepLink({ deepLinkTemplate: 'https://tms.example.com/jobs/{ref}' }, null)).toBeNull();
    expect(tmsDeepLink({ deepLinkTemplate: 'javascript:alert({ref})' }, 'x')).toBeNull();
    expect(tmsDeepLink({ deepLinkTemplate: 'http://tms.example.com/{ref}' }, 'x')).toBeNull();
    expect(tmsDeepLink({ deepLinkTemplate: 'no placeholder' }, 'x')).toBeNull();
    expect(tmsDeepLink({ deepLinkTemplate: '{ref}' }, 'x')).toBeNull();
    expect(tmsDeepLink({}, 'x')).toBeNull();
  });
});
