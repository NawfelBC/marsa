import { createHash } from 'node:crypto';
import type { Mode } from '@marsa/core/enums';
import { angularDistance, portCoordinates } from '@marsa/core/geo';
import { rateRequestsRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import { deliverDemoEmail, type FileStorage, type InboundEmail } from '@marsa/integrations';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

// Supplier replies in a demo company (M15, B259). Nothing is ever sent from a demo company: its rate
// requests land in the demo outbox, so no supplier would answer. Once a batch is approved, each supplier
// "answers" here: a scripted reply for the two demo scenarios (an email, a PDF sheet, an Excel sheet, a
// WhatsApp text the presenter pastes, one silent), or a reply code writes for any other lane ("Try your
// own RFQ"). They enter through the demo inbox like real mail, so the real pipeline reads them, and each
// carries `x-marsa-simulated`, so the screens badge it "Simulated reply". Demo companies only.

export interface ReplyScript {
  supplierName: string;
  afterSeconds: number;
  channel: 'email' | 'whatsapp' | 'silent';
  body: string;
  attachment?: AttachmentSpec;
}

export interface AttachmentSpec {
  kind: 'pdf' | 'xlsx';
  filename: string;
  title?: string;
  lines?: string[];
  preamble?: string[];
  header?: string[];
  rows?: Array<Array<string | number>>;
}

export interface PlannedReply {
  partnerId: string;
  partnerName: string;
  afterSeconds: number;
  channel: 'email' | 'whatsapp' | 'silent';
  body: string;
  attachment: AttachmentSpec | null;
  scripted: boolean;
}

export type ReplyPace = 'normal' | 'fast' | 'off';

const PACE: Record<Exclude<ReplyPace, 'off'>, number> = { normal: 1, fast: 0.25 };

/**
 * Who answers a demo company's request, when and how. Scripted suppliers follow their script; the others
 * get code-written offers, one of them leaving out local charges and the last one silent (so a follow-up
 * is drafted), at 60–180 seconds at the normal pace.
 */
export async function planSupplierReplies(
  scope: TenantDb,
  input: {
    rateRequestId: string;
    scripts: ReplyScript[];
    pace: ReplyPace;
    today: string;
    render: (text: string) => string;
  },
): Promise<PlannedReply[]> {
  if (input.pace === 'off') return [];
  const tenant = await tenantsRepo.getTenant(scope);
  if (!tenant.isDemo) return [];
  const request = await rateRequestsRepo.requestByIdWithQuote(scope, input.rateRequestId);
  const full = request ? await rateRequestsRepo.requestByRef(scope, request.ref) : null;
  if (!request || !full) return [];
  const factor = PACE[input.pace];
  // Only the demo's own partner organisations answer (B259): never a carrier, whose seeded names are
  // real companies; a simulated reply in their name would be an impersonation.
  const kinds = new Map((await rateRequestsRepo.supplierCandidates(scope)).map((c) => [c.id, c.kind]));
  const answering = full.recipients.filter((r) => kinds.get(r.partnerId) === 'partner_agent');
  const others = answering.filter((r) => !input.scripts.some((s) => s.supplierName === r.name));
  const planned: PlannedReply[] = [];
  for (const r of answering) {
    const script = input.scripts.find((s) => s.supplierName === r.name);
    if (script) {
      planned.push({
        partnerId: r.partnerId,
        partnerName: r.name,
        afterSeconds: Math.round(script.afterSeconds * factor),
        channel: script.channel,
        body: input.render(script.body),
        attachment: script.attachment
          ? {
              ...script.attachment,
              ...(script.attachment.title ? { title: input.render(script.attachment.title) } : {}),
              ...(script.attachment.lines ? { lines: script.attachment.lines.map(input.render) } : {}),
              ...(script.attachment.preamble
                ? { preamble: script.attachment.preamble.map(input.render) }
                : {}),
            }
          : null,
        scripted: true,
      });
      continue;
    }
    const i = others.indexOf(r);
    const silent = others.length >= 3 && i === others.length - 1;
    planned.push({
      partnerId: r.partnerId,
      partnerName: r.name,
      afterSeconds: Math.round((60 + ((i * 47) % 120)) * factor),
      channel: silent ? 'silent' : 'email',
      body: silent
        ? ''
        : simulatedReplyText({
            mode: String(request.lane.mode ?? 'sea_fcl') as Mode,
            originCode: (request.lane.originCode as string | null) ?? null,
            destinationCode: (request.lane.destinationCode as string | null) ?? null,
            origin: String(request.lane.origin ?? ''),
            destination: String(request.lane.destination ?? ''),
            cargo: request.cargo,
            supplierName: r.name,
            seed: `${request.ref}:${r.name}`,
            leaveOutLocal: i % 4 === 2,
            today: input.today,
          }),
      attachment: null,
      scripted: false,
    });
  }
  return planned;
}

const GULF = new Set(['AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'IQ', 'IR']);
const MONTH_LONG = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const usd = (v: number, decimals = 0) =>
  `USD ${v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

/** 0–1 from a seed, the same every time (a demo run is repeatable). */
function unit(seed: string, salt: string): number {
  const h = createHash('sha256').update(`${seed}|${salt}`).digest();
  return h.readUInt32BE(0) / 0xffffffff;
}

/**
 * A plausible offer written by code for any lane: prices by mode from the great-circle distance, each
 * supplier 10% below to 15% above, an emergency surcharge on Gulf lanes, local charges unless told to
 * leave them out. Its numbers are made up for the demo, which is why the reply is badged "Simulated".
 */
export function simulatedReplyText(input: {
  mode: Mode;
  originCode: string | null;
  destinationCode: string | null;
  origin: string;
  destination: string;
  cargo: Record<string, unknown>;
  supplierName: string;
  seed: string;
  leaveOutLocal: boolean;
  today: string;
}): string {
  const a = input.originCode ? portCoordinates(input.originCode) : null;
  const b = input.destinationCode ? portCoordinates(input.destinationCode) : null;
  const km = a && b ? Math.max(300, angularDistance(a, b) * 6371) : 6000;
  const spread = 0.9 + unit(input.seed, 'price') * 0.25;
  const gulf = [input.originCode, input.destinationCode].some((c) => c && GULF.has(c.slice(0, 2)));
  const dg = input.cargo.isHazardous === true || Boolean(input.cargo.unNumber);
  const valid = new Date(
    Date.parse(`${input.today}T00:00:00Z`) + (10 + Math.round(unit(input.seed, 'valid') * 18)) * 86_400_000,
  );
  const lines: string[] = [];
  let transit: number;
  if (input.mode === 'air') {
    const perKg = Math.round((1.1 + km * 0.00045) * spread * 100) / 100;
    lines.push(
      `Air freight: ${usd(perKg, 2)} per kg`,
      'Fuel surcharge: USD 0.85 per kg',
      'Security: USD 0.15 per kg',
    );
    if (dg) lines.push('DG handling: USD 0.40 per kg');
    if (gulf) lines.push('War risk surcharge: USD 0.10 per kg');
    if (!input.leaveOutLocal) lines.push('Origin handling and documents: USD 120 per shipment');
    transit = 1 + Math.round(km / 4000);
  } else if (input.mode === 'road') {
    const perTruck = Math.round(((600 + km * 2.2) * spread) / 10) * 10;
    lines.push(
      `Trucking: AED ${perTruck.toLocaleString('en-US')} per truck`,
      'Border and documents: AED 450 per truck',
    );
    transit = 1 + Math.round(km / 700);
  } else if (input.mode === 'sea_lcl') {
    const perWm = Math.round((35 + km * 0.006) * spread);
    lines.push(`Ocean freight: ${usd(perWm)} per W/M`, 'BAF: USD 12 per W/M');
    if (gulf) lines.push('Emergency risk surcharge: USD 8 per W/M');
    if (!input.leaveOutLocal) lines.push('Origin CFS and documents: USD 95 per shipment');
    transit = 6 + Math.round(km / 500);
  } else {
    const containers = Array.isArray(input.cargo.containers)
      ? (input.cargo.containers as Array<{ type?: string }>)
      : [];
    const forty = containers.some((c) => /^40/.test(String(c.type ?? '').replace(/\D+/g, '')));
    const box = forty ? '40ft' : '20ft';
    const freight = Math.round(((450 + km * 0.11) * (forty ? 1.4 : 1) * spread) / 10) * 10;
    lines.push(
      `Ocean freight: ${usd(freight)} per ${box}`,
      `BAF: ${usd(Math.round((freight * 0.12) / 5) * 5)} per ${box}`,
    );
    if (dg) lines.push(`DG surcharge: USD 240 per ${box}`);
    if (gulf) lines.push(`Emergency risk surcharge: USD 125 per ${box}`);
    if (!input.leaveOutLocal) lines.push(`THC origin: USD 230 per ${box}`, 'B/L fee: USD 75 per B/L');
    transit = 4 + Math.round(km / 550);
  }
  return [
    'Dear Reema,',
    '',
    `Our offer for ${input.origin} to ${input.destination}:`,
    ...lines,
    '',
    `Transit about ${transit} days. Valid until ${MONTH_LONG.format(valid)}.`,
    '',
    'Regards,',
    input.supplierName,
  ].join('\n');
}

/** A PDF or Excel attachment as a supplier sends it. */
export async function renderAttachment(
  spec: AttachmentSpec,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (spec.kind === 'pdf') {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595, 842]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    page.drawText(spec.title ?? spec.filename, { x: 50, y: 780, size: 15, font: bold });
    (spec.lines ?? []).forEach((line, i) => page.drawText(line, { x: 50, y: 745 - i * 18, size: 11, font }));
    return { bytes: await pdf.save({ useObjectStreams: false }), contentType: 'application/pdf' };
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Offer');
  for (const line of spec.preamble ?? []) ws.addRow([line]);
  if (spec.preamble?.length) ws.addRow([]);
  ws.addRow(spec.header ?? []);
  for (const row of spec.rows ?? []) ws.addRow(row);
  const buf = await wb.xlsx.writeBuffer();
  return {
    bytes: new Uint8Array(buf as ArrayBuffer),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

/**
 * One supplier's reply delivered into the demo inbox, as their answer to the request (`RE: [RR-n] …`).
 * Returns the stored message for the caller to queue `message.received`, like the mailbox sync.
 */
export async function deliverSupplierReply(
  deps: { scope: TenantDb; storage: FileStorage; now: Date },
  input: {
    rateRequestId: string;
    partnerId: string;
    body: string;
    attachment: AttachmentSpec | null;
    /** The demo mailbox the requests went from. */
    to: string;
  },
): Promise<{ id: string; status: string } | null> {
  const tenant = await tenantsRepo.getTenant(deps.scope);
  if (!tenant.isDemo) return null;
  const request = await rateRequestsRepo.requestByIdWithQuote(deps.scope, input.rateRequestId);
  const full = request ? await rateRequestsRepo.requestByRef(deps.scope, request.ref) : null;
  const supplier = full?.recipients.find((r) => r.partnerId === input.partnerId);
  if (!request || !full || !supplier || !supplier.emails[0]) return null;
  const attachments: InboundEmail['attachments'] = [];
  if (input.attachment) {
    const file = await renderAttachment(input.attachment);
    attachments.push({
      id: null,
      filename: input.attachment.filename,
      contentType: file.contentType,
      sizeBytes: file.bytes.byteLength,
      isInline: false,
      contentId: null,
      bytes: file.bytes,
    });
  }
  const lane = `${String(request.lane.origin ?? '')} to ${String(request.lane.destination ?? '')}`;
  const stored = await deliverDemoEmail(
    { scope: deps.scope, storage: deps.storage },
    {
      externalId: `demo-supplier-reply:${request.id}:${supplier.partnerId}`,
      internetMessageId: `<reply-${request.id}-${supplier.partnerId}@demo.marsa.local>`,
      threadExternalId: null,
      // From the contact the request went to (B271); the company address when none.
      from: {
        address: supplier.contactEmail ?? supplier.emails[0],
        name: supplier.contactName ?? supplier.name,
      },
      to: [input.to],
      cc: [],
      subject: `RE: [${request.ref}] Rate request: ${lane}`,
      bodyText: input.body,
      bodyHtml: null,
      receivedAt: deps.now,
      headers: { 'x-marsa-simulated': '1' },
      attachments,
      raw: null,
    },
  );
  return stored ? { id: stored.id, status: stored.status } : null;
}
