import { ok, type Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';
import type { FileStorage } from '../storage/types';
import type { TmsAdapter, TmsShipment } from './types';

// The TMS export (04 §8): shipments written as a monthly CSV and as CargoWise-style XML files (one
// UniversalShipment per job, the shape eAdaptor imports), for the forwarder to import. One-way: nothing
// is read back and there is no deep link. Idempotent by key.

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const xml = (s: string | null) =>
  (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const HEADER = 'key,ref,mode,direction,origin,destination,etd,eta,customer,containers,mbl,awb';

/** A CargoWise-style UniversalShipment (sample shape; a real eAdaptor mapping is per client). */
export function universalShipmentXml(s: TmsShipment): string {
  const containers = s.containers
    .map(
      (c) =>
        `      <Container><ContainerNumber>${xml(c.number)}</ContainerNumber><ContainerType><Code>${xml(c.type)}</Code></ContainerType></Container>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<UniversalShipment xmlns="http://www.cargowise.com/Schemas/Universal/2011/11" version="1.1">
  <Shipment>
    <DataContext><DataTargetCollection><DataTarget><Type>ForwardingShipment</Type><Key>${xml(s.tmsRef)}</Key></DataTarget></DataTargetCollection></DataContext>
    <ShipmentReference>${xml(s.ref)}</ShipmentReference>
    <TransportMode><Code>${s.mode === 'air' ? 'AIR' : s.mode === 'road' ? 'ROA' : 'SEA'}</Code></TransportMode>
    <PortOfOrigin><Code>${xml(s.originCode)}</Code></PortOfOrigin>
    <PortOfDestination><Code>${xml(s.destinationCode)}</Code></PortOfDestination>
    <WayBillNumber>${xml(s.mblNo ?? s.awbNo)}</WayBillNumber>
    <ContainerCollection>
${containers}
    </ContainerCollection>
  </Shipment>
</UniversalShipment>
`;
}

export class ExportTmsAdapter implements TmsAdapter {
  readonly adapter = 'tms/export';
  readonly label = 'TMS export';

  constructor(
    private readonly storage: FileStorage,
    private readonly tenantId: string,
    private readonly now: () => Date,
  ) {}

  private csvKey() {
    return `exports/${this.tenantId}/tms-shipments-${this.now().toISOString().slice(0, 7)}.csv`;
  }

  async listShipments(): Promise<Result<TmsShipment[], IntegrationError>> {
    return ok([]);
  }

  async upsertShipment(s: TmsShipment, key: string): Promise<Result<{ tmsRef: string }, IntegrationError>> {
    const csvKey = this.csvKey();
    const stored = await this.storage.get(csvKey);
    const text = stored ? new TextDecoder().decode(stored.bytes) : `${HEADER}\n`;
    const tmsRef = s.tmsRef ?? s.ref;
    if (!text.split('\n').some((l) => l.startsWith(`${cell(key)},`))) {
      const row = [
        key,
        s.ref,
        s.mode,
        s.direction,
        s.originCode,
        s.destinationCode,
        s.etd,
        s.eta,
        s.customerName,
        s.containers.map((c) => c.number).join(' '),
        s.mblNo,
        s.awbNo,
      ]
        .map(cell)
        .join(',');
      await this.storage.put(csvKey, new TextEncoder().encode(`${text}${row}\n`), 'text/csv');
    }
    await this.storage.put(
      `exports/${this.tenantId}/tms-xml/${s.ref.replace(/[^A-Za-z0-9-]/g, '')}.xml`,
      new TextEncoder().encode(universalShipmentXml({ ...s, tmsRef })),
      'application/xml',
    );
    return ok({ tmsRef });
  }

  async attachDocument(
    tmsRef: string,
    file: { filename: string; contentType: string; bytes: Uint8Array },
  ): Promise<Result<void, IntegrationError>> {
    const name = file.filename.replace(/[^A-Za-z0-9._-]/g, '_');
    await this.storage.put(
      `exports/${this.tenantId}/tms-documents/${tmsRef.replace(/[^A-Za-z0-9-]/g, '')}/${name}`,
      file.bytes,
      file.contentType,
    );
    return ok(undefined);
  }

  deepLink(): string | null {
    return null;
  }
}
