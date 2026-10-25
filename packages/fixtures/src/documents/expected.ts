import type { ShippingDocument } from './data';

// The golden expectations of a document (10-testing §4.3): paths into the extraction output, with the
// critical fields of 06 §10 marked critical (98%) and the rest at 95%.

type Scorer = 'exact' | 'normalizedId' | 'numeric' | 'fuzzyText' | 'setMatch';
export interface Expectation {
  value: unknown;
  scorer: Scorer;
  critical?: boolean;
  tolerance?: { absolute?: number; relative?: number };
}

const crit = (value: unknown, scorer: Scorer, tolerance?: Expectation['tolerance']): Expectation => ({
  value,
  scorer,
  critical: true,
  ...(tolerance ? { tolerance } : {}),
});
const field = (value: unknown, scorer: Scorer, tolerance?: Expectation['tolerance']): Expectation => ({
  value,
  scorer,
  ...(tolerance ? { tolerance } : {}),
});
const kg = { absolute: 0.5 };

/** Countries are returned as ISO 3166 alpha-2 codes (06 §10 Party). */
export function expectedFields(d: ShippingDocument): Record<string, Expectation> {
  switch (d.kind) {
    case 'bill_of_lading':
      return {
        'blNumber.value': crit(d.blNumber, 'normalizedId'),
        'containers.*.number.value': crit(
          d.containers.map((c) => c.number),
          'setMatch',
        ),
        'packagesTotal.value': crit(d.packagesTotal, 'numeric'),
        'grossWeightKgTotal.value': crit(d.grossWeightKgTotal, 'numeric', kg),
        'shipper.name.value': crit(d.shipper.name, 'fuzzyText'),
        'consignee.name.value': crit(d.consignee.name, 'fuzzyText'),
        'portOfLoading.value': crit(d.portOfLoading, 'fuzzyText'),
        'portOfDischarge.value': crit(d.portOfDischarge, 'fuzzyText'),
        'containers.*.seal.value': field(
          d.containers.map((c) => c.seal),
          'setMatch',
        ),
        'vessel.value': field(d.vessel, 'fuzzyText'),
        'voyage.value': field(d.voyage, 'normalizedId'),
        'isDraft.value': field(d.isDraft, 'exact'),
        'freightTerms.value': field(d.freightTerms, 'exact'),
        'hsCodes.*.value': field(d.hsCodes, 'setMatch'),
      };
    case 'air_waybill':
      return {
        'awbNumber.value': crit(d.awbNumber, 'normalizedId'),
        'pieces.value': crit(d.pieces, 'numeric'),
        'grossWeightKg.value': crit(d.grossWeightKg, 'numeric', kg),
        'airportOfDeparture.value': crit(d.airportOfDeparture, 'normalizedId'),
        'airportOfDestination.value': crit(d.airportOfDestination, 'normalizedId'),
        'chargeableWeightKg.value': field(d.chargeableWeightKg, 'numeric', kg),
        'shipper.name.value': field(d.shipper.name, 'fuzzyText'),
        'consignee.name.value': field(d.consignee.name, 'fuzzyText'),
        'chargesTerms.value': field(d.chargesTerms, 'exact'),
      };
    case 'commercial_invoice':
      return {
        'invoiceNumber.value': crit(d.invoiceNumber, 'normalizedId'),
        'total.value': crit(d.total, 'numeric', { absolute: 0.01 }),
        'currency.value': crit(d.currency, 'exact'),
        'lines.*.amount.value': crit(
          d.lines.map((l) => l.amount),
          'setMatch',
        ),
        'seller.name.value': field(d.seller.name, 'fuzzyText'),
        'buyer.name.value': field(d.buyer.name, 'fuzzyText'),
        'incoterm.value': field(d.incoterm, 'exact'),
        'subtotal.value': field(d.subtotal, 'numeric', { absolute: 0.01 }),
        'packagesTotal.value': field(d.packagesTotal, 'numeric'),
        'grossWeightKg.value': field(d.grossWeightKg, 'numeric', kg),
        ...(d.netWeightKg === null ? {} : { 'netWeightKg.value': field(d.netWeightKg, 'numeric', kg) }),
        ...(d.shipping
          ? {
              'notifyParty.name.value': field(d.shipping.notify.name, 'fuzzyText'),
              'vessel.value': field(d.shipping.vessel, 'fuzzyText'),
              'portOfLoading.value': field(d.shipping.portOfLoading, 'fuzzyText'),
              'portOfDischarge.value': field(d.shipping.portOfDischarge, 'fuzzyText'),
            }
          : {}),
      };
    case 'packing_list':
      return {
        'totals.packages.value': crit(d.totals.packages, 'numeric'),
        'totals.grossWeightKg.value': crit(d.totals.grossWeightKg, 'numeric', kg),
        'totals.netWeightKg.value': field(d.totals.netWeightKg, 'numeric', kg),
        'containerNumbers.*.value': field(d.containerNumbers, 'setMatch'),
        'shipper.name.value': field(d.shipper.name, 'fuzzyText'),
        'consignee.name.value': field(d.consignee.name, 'fuzzyText'),
        ...(d.ports
          ? {
              'portOfLoading.value': field(d.ports.portOfLoading, 'fuzzyText'),
              'portOfDischarge.value': field(d.ports.portOfDischarge, 'fuzzyText'),
            }
          : {}),
      };
    case 'certificate_of_origin':
      return {
        'countryOfOrigin.value': crit(d.countryOfOrigin, 'normalizedId'),
        'invoiceReference.value': crit(d.invoiceReference, 'normalizedId'),
        'certificateNumber.value': field(d.certificateNumber, 'normalizedId'),
        'exporter.name.value': field(d.exporter.name, 'fuzzyText'),
        'consignee.name.value': field(d.consignee.name, 'fuzzyText'),
      };
    case 'arrival_notice':
      return {
        'blNumber.value': crit(d.blNumber, 'normalizedId'),
        'eta.value': crit(d.eta, 'exact'),
        'containers.*.number.value': crit(
          d.containers.map((c) => c.number),
          'setMatch',
        ),
        'vessel.value': field(d.vessel, 'fuzzyText'),
        'freeTimeDays.value': field(d.freeTimeDays, 'numeric'),
      };
    case 'delivery_order':
      return {
        'doNumber.value': crit(d.doNumber, 'normalizedId'),
        'blNumber.value': crit(d.blNumber, 'normalizedId'),
        'containers.*.value': field(d.containers, 'setMatch'),
        'validUntil.value': field(d.validUntil, 'exact'),
      };
  }
}
