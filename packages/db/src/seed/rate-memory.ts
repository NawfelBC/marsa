import { createHash } from 'node:crypto';
import { anchorDate, at, type Anchor } from '@marsa/core/anchor';
import { currencyExponent } from '@marsa/core/format';
import { dedupeMaterial } from '@marsa/core/rate-memory';
import { ALL_DEMO_ORGANIZATIONS, DEMO_IMPORT, DEMO_RATE_MEMORY, type DemoObservation } from '@marsa/fixtures';
import type { Database } from '../client';
import * as s from '../schema';

// The demo's rate memory (M14, 09 §1.6): a finished "Past emails (90 days)" import, one past email per
// remembered price (an `upload` message: never in the inbox, never acted on), and the observations, all
// still to be confirmed. Nothing here changes a canonical figure: past mail is outside every live count.

const MODE: Record<DemoObservation['mode'], string> = {
  air: 'Air freight',
  sea_fcl: 'Sea freight FCL',
  sea_lcl: 'Sea freight LCL',
  road: 'Road freight',
};
const UNIT: Record<DemoObservation['unit'], string> = {
  per_kg: 'per kg',
  per_wm: 'per W/M',
  per_20: 'per 20GP',
  per_40: 'per 40GP',
  per_40hc: 'per 40HC',
  per_shipment: 'per truck',
};

const money = (o: DemoObservation) =>
  `${o.currency} ${o.price.toLocaleString('en-US', { minimumFractionDigits: o.price % 1 ? 2 : 0 })}`;

export async function insertRateMemory(
  database: Database,
  input: { tenantId: string; anchor: Anchor; organizations: Record<string, string> },
): Promise<number> {
  const { tenantId, anchor } = input;
  const [connection] = await database
    .insert(s.connections)
    .values({ tenantId, kind: 'mail_import', status: 'connected', displayName: 'Imported past emails' })
    .returning({ id: s.connections.id });
  const [imp] = await database
    .insert(s.imports)
    .values({
      tenantId,
      source: 'upload',
      status: 'done',
      connectionId: connection!.id,
      filename: DEMO_IMPORT.filename,
      days: 90,
      startedAt: at(anchor, { days: -DEMO_IMPORT.daysAgo, at: '16:10' }),
      finishedAt: at(anchor, { days: -DEMO_IMPORT.daysAgo, at: '16:21' }),
      messagesRead: DEMO_IMPORT.messagesRead,
      messagesStored: DEMO_IMPORT.messagesStored,
      ratesObserved: DEMO_RATE_MEMORY.length,
    })
    .returning({ id: s.imports.id });
  const known = new Map(ALL_DEMO_ORGANIZATIONS.map((o) => [o.key, o]));
  let n = 0;
  for (const o of DEMO_RATE_MEMORY) {
    n++;
    const orgId = input.organizations[o.party] ?? null;
    const org = known.get(o.party);
    if (!org || !orgId) throw new Error(`demo rate memory names an unknown organization: ${o.party}`);
    const party = org.name;
    const when = at(anchor, { days: -o.daysAgo, at: o.kind === 'sold' ? '11:20' : '09:05' });
    const validTo = o.validToDays === null ? null : anchorDate(anchor, o.validToDays);
    const lane = `${o.origin[1]} to ${o.destination[1]}`;
    const priceLine = `${MODE[o.mode]} ${lane}${o.equipment ? `, ${o.equipment}` : ''}: ${money(o)} ${UNIT[o.unit]}`;
    const validity = validTo ? `Valid until ${validTo}.` : '';
    const sold = o.kind === 'sold';
    const subject = sold ? `RE: Rate request ${lane} | ${o.quote}` : `RE: Rate request ${lane}`;
    const body = sold
      ? `Dear team,\n\nThank you for your enquiry. Please find our offer ${o.quote}:\n\n${priceLine}\n\n${validity}\n\nBest regards,\nKanzara Cargo Sales`
      : `Dear Kanzara team,\n\nOur rate ${priceLine}. ${validity}\n\nBest regards,\n${party}`;
    const messageId = `<demo-memory-${n}@${sold ? 'kanzaracargo.ae' : 'partner.example'}>`;
    const [message] = await database
      .insert(s.messages)
      .values({
        tenantId,
        channel: 'email',
        direction: sold ? 'outbound' : 'inbound',
        connectionId: connection!.id,
        externalId: `upload:demo-memory-${n}`,
        internetMessageId: messageId,
        threadId: messageId,
        fromAddress: sold
          ? 'quotes@kanzaracargo.ae'
          : `rates@${party.toLowerCase().replace(/[^a-z0-9]+/g, '')}.example`,
        fromName: sold ? 'Kanzara Cargo Sales' : party,
        to: sold
          ? [`logistics@${party.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.example`]
          : ['ops@kanzaracargo.ae'],
        subject,
        bodyText: body,
        receivedAt: when,
        sentAt: sold ? when : null,
        status: 'processed',
        classification: sold ? 'quote_sent' : 'rate_reply',
        organizationId: orgId,
        source: 'upload',
        importId: imp!.id,
        ratesReadAt: at(anchor, { days: -DEMO_IMPORT.daysAgo, at: '16:20' }),
        createdAt: at(anchor, { days: -DEMO_IMPORT.daysAgo, at: '16:15' }),
      })
      .returning({ id: s.messages.id });
    const priceMinor = Math.round(o.price * 10 ** currencyExponent(o.currency));
    const confidence = o.confidence ?? 0.93;
    await database.insert(s.rateObservations).values({
      tenantId,
      kind: o.kind,
      mode: o.mode,
      originCode: o.origin[0],
      originText: o.origin[1],
      destinationCode: o.destination[0],
      destinationText: o.destination[1],
      unit: o.unit,
      equipment: o.equipment,
      priceMinor,
      currency: o.currency,
      validTo,
      organizationId: orgId,
      carrierId: org.kind === 'carrier' ? orgId : null,
      observedAt: when,
      sourceMessageId: message!.id,
      sourceKind: o.sourceKind,
      confidence,
      evidence: {
        fields: {
          price: { quote: `${money(o)} ${UNIT[o.unit]}`, confidence },
          origin: { quote: o.origin[1], confidence: 0.95 },
          destination: { quote: o.destination[1], confidence: 0.95 },
          ...(validTo ? { validTo: { quote: validity.replace(/\.$/, ''), confidence: 0.9 } } : {}),
        },
        partyName: party,
      },
      dedupeKey: createHash('sha256')
        .update(
          dedupeMaterial({
            tenantId,
            kind: o.kind,
            mode: o.mode,
            originCode: o.origin[0],
            originText: o.origin[1],
            destinationCode: o.destination[0],
            destinationText: o.destination[1],
            equipment: o.equipment,
            unit: o.unit,
            priceMinor,
            currency: o.currency,
            observedOn: anchorDate(anchor, -o.daysAgo),
            sourceRef: messageId,
          }),
        )
        .digest('hex'),
      createdAt: at(anchor, { days: -DEMO_IMPORT.daysAgo, at: '16:18' }),
    });
  }
  return n;
}
