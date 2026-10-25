import type { Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';

// The TMS edge (04 §8): Marsa never replaces the forwarder's TMS. It can read shipments from one, and,
// through an approved approval only (D4), write a shipment or attach a document back.

export interface TmsShipment {
  ref: string;
  tmsRef: string | null;
  mode: string;
  direction: string;
  originCode: string | null;
  destinationCode: string | null;
  etd: string | null;
  eta: string | null;
  customerName: string | null;
  containers: Array<{ number: string; type: string }>;
  mblNo: string | null;
  awbNo: string | null;
}

export interface TmsAdapter {
  readonly adapter: string;
  readonly label: string;
  listShipments(since: Date): Promise<Result<TmsShipment[], IntegrationError>>;
  /** Idempotent by key: the same key never creates a second job. */
  upsertShipment(shipment: TmsShipment, key: string): Promise<Result<{ tmsRef: string }, IntegrationError>>;
  attachDocument(
    tmsRef: string,
    file: { filename: string; contentType: string; bytes: Uint8Array },
    key: string,
  ): Promise<Result<void, IntegrationError>>;
  /** A link that opens the job in the TMS, when the TMS has one ("Open in CargoWise"). */
  deepLink(tmsRef: string): string | null;
}
