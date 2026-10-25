import { ok, type Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';
import type { TmsAdapter, TmsShipment } from './types';

// A mock TMS for the demo and tests (04 §8): an in-memory job list with CargoWise-like references
// ("S00012345") and no deep link, so "Open in CargoWise" stays disabled with "CargoWise not connected".

export class MockTmsAdapter implements TmsAdapter {
  readonly adapter = 'tms/mock';
  readonly label = 'CargoWise (mock)';
  private readonly jobs = new Map<string, TmsShipment & { tmsRef: string }>();
  private readonly attachments = new Map<string, string[]>();
  private seq = 12_340;

  constructor(seed: TmsShipment[] = []) {
    for (const s of seed) this.jobs.set(s.ref, { ...s, tmsRef: s.tmsRef ?? this.next() });
  }

  private next() {
    return `S${String(++this.seq).padStart(8, '0')}`;
  }

  async listShipments(): Promise<Result<TmsShipment[], IntegrationError>> {
    return ok([...this.jobs.values()]);
  }

  async upsertShipment(s: TmsShipment, key: string): Promise<Result<{ tmsRef: string }, IntegrationError>> {
    const existing = this.jobs.get(s.ref) ?? this.jobs.get(key);
    const tmsRef = existing?.tmsRef ?? s.tmsRef ?? this.next();
    this.jobs.set(s.ref, { ...s, tmsRef });
    return ok({ tmsRef });
  }

  async attachDocument(tmsRef: string, file: { filename: string }): Promise<Result<void, IntegrationError>> {
    this.attachments.set(tmsRef, [...(this.attachments.get(tmsRef) ?? []), file.filename]);
    return ok(undefined);
  }

  attachedTo(tmsRef: string): string[] {
    return this.attachments.get(tmsRef) ?? [];
  }

  deepLink(): string | null {
    return null;
  }
}
