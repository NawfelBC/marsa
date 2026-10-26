import type {
  AirWaybill,
  ArrivalNotice,
  BillOfLading,
  CertificateOfOrigin,
  CommercialInvoice,
  DeliveryOrder,
  Party,
  PackingList,
  ShippingDocument,
} from './data';

// HTML layouts for the synthetic documents, printed to PDF by Chromium (real text layer, correct Arabic
// shaping and right-to-left text). Several layouts per type, and number styles that real paperwork
// uses ("18,400.000 KGS", "18.400,000 kg"), so extraction is not tuned to one template.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Western grouping with a fixed number of decimals: 18,400.000 */
export const fmt = (n: number, decimals = 2) =>
  n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
/** European style: 18.400,000 */
const fmtEu = (n: number, decimals = 3) =>
  n.toLocaleString('de-DE', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toArabicDigits = (s: string) => s.replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]!);
const date = (iso: string, style: number) => {
  const [y, m, d] = iso.split('-');
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (style === 1) return `${d}/${m}/${y}`;
  if (style === 2) return `${d}-${months[Number(m) - 1]}-${y}`;
  return iso;
};

const BASE_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Helvetica, Arial, sans-serif; font-size: 10.5px; color: #111; margin: 0; padding: 28px 32px; }
  h1 { font-size: 18px; margin: 0 0 4px; letter-spacing: 0.04em; }
  table { border-collapse: collapse; width: 100%; }
  td, th { border: 1px solid #333; padding: 4px 6px; vertical-align: top; text-align: left; }
  th { background: #eee; font-size: 9.5px; text-transform: uppercase; }
  .label { font-size: 8.5px; color: #444; text-transform: uppercase; display: block; margin-bottom: 2px; }
  .box { border: 1px solid #333; padding: 6px; min-height: 48px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0; }
  .grid > .box { margin: -1px 0 0 -1px; }
  .right { text-align: right; }
  .draft { position: fixed; top: 300px; left: 120px; font-size: 96px; color: rgba(200, 0, 0, 0.12); transform: rotate(-30deg); }
  .mono { font-family: Courier, monospace; }
  .muted { color: #555; }
  .stamp { border: 2px solid #1a4c8b; color: #1a4c8b; border-radius: 50%; width: 120px; height: 120px; display: flex; align-items: center; justify-content: center; text-align: center; font-size: 10px; }
`;

const page = (body: string, opts: { rtl?: boolean; css?: string } = {}) =>
  `<!doctype html><html${opts.rtl ? ' dir="rtl" lang="ar"' : ' lang="en"'}><head><meta charset="utf-8"><style>${BASE_CSS}${
    opts.rtl
      ? 'body { font-family: "Geeza Pro", "Noto Naskh Arabic", "Arial", sans-serif; font-size: 12px; } th, td { text-align: right; }'
      : ''
  }${opts.css ?? ''}</style></head><body>${body}</body></html>`;

const party = (label: string, p: Party) =>
  `<div class="box"><span class="label">${label}</span><strong>${esc(p.name)}</strong><br>${esc(p.address)}${p.country ? `<br>${esc(p.country)}` : ''}</div>`;

// ---------- Bills of lading ----------

function billOfLading(d: BillOfLading): string {
  const weight = (n: number) =>
    d.layout === 1 ? `${fmtEu(n)} kg` : d.layout === 3 ? `${fmt(n, 0)} KG` : `${fmt(n, 3)} KGS`;
  const containerRows = d.containers
    .map(
      (c) =>
        `<tr><td class="mono">${c.number}</td><td class="mono">${c.seal}</td><td>${c.type}</td><td class="right">${c.packages}</td><td class="right">${weight(c.grossWeightKg)}</td><td class="right">${fmt(c.volumeCbm, 3)} CBM</td></tr>`,
    )
    .join('');
  const draft = d.isDraft ? '<div class="draft">DRAFT</div>' : '';
  const header = `<h1>${d.title}${d.isDraft ? ' — DRAFT' : ''}</h1><div class="muted">${esc(d.carrier)}${
    d.blKind === 'house' ? ' · House bill issued by Kanzara Cargo Services LLC as agent' : ''
  }</div>`;
  const refs = `<table style="margin: 10px 0"><tr><th>B/L No.</th><th>Vessel</th><th>Voyage</th><th>Port of loading</th><th>Port of discharge</th></tr>
    <tr><td class="mono">${d.blNumber}</td><td>${d.vessel}</td><td>${d.voyage}</td><td>${esc(d.portOfLoading)}</td><td>${esc(d.portOfDischarge)}</td></tr></table>`;
  const goods = `<table><tr><th>Container / Seal</th><th>Seal</th><th>Type</th><th>Packages</th><th>Gross weight</th><th>Measurement</th></tr>${containerRows}
    <tr><td colspan="3"><span class="label">Description of goods</span>${d.packagesTotal} ${d.packageType} ${esc(d.goodsDescription.toUpperCase())}<br>HS CODE: ${d.hsCodes.join(', ')}</td>
    <td class="right"><strong>${d.packagesTotal}</strong></td><td class="right"><strong>${weight(d.grossWeightKgTotal)}</strong></td><td class="right">${fmt(d.volumeCbmTotal, 3)} CBM</td></tr></table>`;
  const footer = `<table style="margin-top: 10px"><tr><th>Freight</th><th>Place and date of issue</th><th>Shipped on board</th><th>Number of originals</th></tr>
    <tr><td>FREIGHT ${d.freightTerms.toUpperCase()}</td><td>Dubai, ${date(d.issueDate, d.layout % 3)}</td><td>${date(d.onBoardDate, d.layout % 3)}</td><td>${d.originals === 0 ? 'ZERO (0) — SEA WAYBILL' : `THREE (${d.originals})`}</td></tr></table>`;
  if (d.layout === 2) {
    // Label and value list, as some NVOCC house bills print it.
    return page(
      `${draft}${header}<div style="margin-top: 12px; line-height: 1.7">
      SHIPPER: ${esc(d.shipper.name.toUpperCase())}, ${esc(d.shipper.address)}<br>
      CONSIGNEE: ${esc(d.consignee.name.toUpperCase())}, ${esc(d.consignee.address)}<br>
      NOTIFY PARTY: ${esc(d.notify.name.toUpperCase())}<br>
      B/L NUMBER: <span class="mono">${d.blNumber}</span> · VESSEL/VOYAGE: ${d.vessel} / ${d.voyage}<br>
      PORT OF LOADING: ${esc(d.portOfLoading.toUpperCase())} · PORT OF DISCHARGE: ${esc(d.portOfDischarge.toUpperCase())}<br>
      ${d.containers.map((c) => `CONTAINER: ${c.number} SEAL ${c.seal} (${c.type}) ${c.packages} ${d.packageType} ${weight(c.grossWeightKg)}`).join('<br>')}<br>
      ${d.packagesTotal} ${d.packageType} ${esc(d.goodsDescription.toUpperCase())} · HS ${d.hsCodes.join(', ')}<br>
      GROSS WEIGHT: ${weight(d.grossWeightKgTotal)} · MEASUREMENT: ${fmt(d.volumeCbmTotal, 3)} CBM<br>
      FREIGHT ${d.freightTerms.toUpperCase()} · ISSUED ${date(d.issueDate, 2)} · ON BOARD ${date(d.onBoardDate, 2)} · ORIGINALS: ${d.originals}</div>`,
    );
  }
  return page(
    `${draft}${header}<div class="grid" style="margin-top: 12px">${party('Shipper / Exporter', d.shipper)}${party('Consignee', d.consignee)}${party('Notify party', d.notify)}<div class="box"><span class="label">Carrier</span>${esc(d.carrier)}</div></div>${refs}${goods}${footer}`,
    {
      css:
        d.layout === 3
          ? 'body { font-family: Courier, monospace; font-size: 10px; } th { background: none; }'
          : '',
    },
  );
}

// ---------- Air waybills ----------

function airWaybill(d: AirWaybill): string {
  return page(`<h1>AIR WAYBILL</h1><div class="muted">${esc(d.airline)} · Not negotiable</div>
    <table style="margin-top: 10px"><tr><th>MAWB number</th><th>HAWB number</th><th>Airport of departure</th><th>Airport of destination</th></tr>
    <tr><td class="mono">${d.awbNumber}</td><td class="mono">${d.hawbNumber ?? '—'}</td><td>${d.airportOfDeparture}</td><td>${d.airportOfDestination}</td></tr></table>
    <div class="grid" style="margin-top: 10px">${party("Shipper's name and address", d.shipper)}${party("Consignee's name and address", d.consignee)}</div>
    <table style="margin-top: 10px"><tr><th>Flight / Date</th><th>No. of pieces</th><th>Gross weight</th><th>Chargeable weight</th><th>Nature and quantity of goods</th></tr>
    <tr><td>${d.flights.map((f) => `${f.flight} / ${date(f.date, d.layout + 1)}`).join('<br>')}</td><td class="right">${d.pieces}</td><td class="right">${fmt(d.grossWeightKg, 1)} K</td><td class="right">${fmt(d.chargeableWeightKg, 1)} K</td><td>${esc(d.natureOfGoods)}</td></tr></table>
    <p>Charges: ${d.chargesTerms.toUpperCase()} · Executed on ${date(d.issueDate, 0)} at Dubai</p>`);
}

// ---------- Commercial invoices ----------

const ARABIC_LABELS = {
  title: 'فاتورة تجارية',
  number: 'رقم الفاتورة',
  date: 'التاريخ',
  seller: 'البائع',
  buyer: 'المشتري',
  currency: 'العملة',
  incoterm: 'شروط التسليم',
  description: 'الوصف',
  hs: 'رمز النظام المنسق',
  qty: 'الكمية',
  price: 'سعر الوحدة',
  amount: 'المبلغ',
  origin: 'بلد المنشأ',
  subtotal: 'المجموع الفرعي',
  freight: 'الشحن',
  insurance: 'التأمين',
  total: 'الإجمالي',
  packages: 'عدد الطرود',
  gross: 'الوزن القائم',
  net: 'الوزن الصافي',
};

/** The shipping details some export invoices print under the parties. */
function shipping(d: CommercialInvoice): string {
  const x = d.shipping;
  if (!x) return '';
  if (d.layout === 2) {
    return `<p style="line-height: 1.7">NOTIFY: ${esc(x.notify.name.toUpperCase())}<br>SHIPPED PER: ${esc(x.vessel)} · FROM ${esc(x.portOfLoading.toUpperCase())} TO ${esc(x.portOfDischarge.toUpperCase())}</p>`;
  }
  return `<table style="margin-top: 10px"><tr><th>Notify party</th><th>Vessel / voyage</th><th>Port of loading</th><th>Port of discharge</th></tr>
    <tr><td>${esc(x.notify.name)}</td><td>${esc(x.vessel)}</td><td>${esc(x.portOfLoading)}</td><td>${esc(x.portOfDischarge)}</td></tr></table>`;
}

function commercialInvoice(d: CommercialInvoice): string {
  if (d.language === 'ar') {
    const L = ARABIC_LABELS;
    const num = (n: number, decimals = 2) => toArabicDigits(fmt(n, decimals));
    return page(
      `<h1>${L.title} <span class="muted" style="font-size: 12px">COMMERCIAL INVOICE</span></h1>
      <table style="margin-top: 10px"><tr><th>${L.number}</th><th>${L.date}</th><th>${L.currency}</th><th>${L.incoterm}</th></tr>
      <tr><td class="mono">${d.invoiceNumber}</td><td>${toArabicDigits(date(d.invoiceDate, 1))}</td><td>${d.currency}</td><td>${d.incoterm}</td></tr></table>
      <div class="grid" style="margin-top: 10px">${party(L.seller, d.seller)}${party(L.buyer, d.buyer)}</div>
      <table style="margin-top: 10px"><tr><th>${L.description}</th><th>${L.hs}</th><th>${L.qty}</th><th>${L.price}</th><th>${L.amount}</th><th>${L.origin}</th></tr>
      ${d.lines.map((l) => `<tr><td>${esc(l.description)}</td><td>${l.hsCode}</td><td>${num(l.quantity, 0)} ${l.unit}</td><td>${num(l.unitPrice)}</td><td>${num(l.amount)}</td><td>${l.countryOfOrigin}</td></tr>`).join('')}
      <tr><td colspan="4">${L.subtotal}</td><td colspan="2">${num(d.subtotal)}</td></tr>
      <tr><td colspan="4">${L.freight}</td><td colspan="2">${num(d.freight)}</td></tr>
      <tr><td colspan="4">${L.insurance}</td><td colspan="2">${num(d.insurance)}</td></tr>
      <tr><td colspan="4"><strong>${L.total}</strong></td><td colspan="2"><strong>${num(d.total)} ${d.currency}</strong></td></tr></table>
      <p>${L.packages}: ${num(d.packagesTotal, 0)} · ${L.gross}: ${num(d.grossWeightKg, 1)} كغ${d.netWeightKg === null ? '' : ` · ${L.net}: ${num(d.netWeightKg, 1)} كغ`}</p>`,
      { rtl: true },
    );
  }
  const rows = d.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.description)}</td><td>${l.hsCode}</td><td class="right">${l.quantity} ${l.unit}</td><td class="right">${fmt(l.unitPrice)}</td><td class="right">${fmt(l.amount)}</td><td>${l.countryOfOrigin}</td></tr>`,
    )
    .join('');
  const totals = `<tr><td colspan="4" class="right">Subtotal</td><td class="right">${fmt(d.subtotal)}</td><td></td></tr>
    ${d.freight ? `<tr><td colspan="4" class="right">Freight</td><td class="right">${fmt(d.freight)}</td><td></td></tr>` : ''}
    ${d.insurance ? `<tr><td colspan="4" class="right">Insurance</td><td class="right">${fmt(d.insurance)}</td><td></td></tr>` : ''}
    <tr><td colspan="4" class="right"><strong>TOTAL ${d.currency}</strong></td><td class="right"><strong>${fmt(d.total)}</strong></td><td></td></tr>`;
  const head =
    d.layout === 1
      ? `<div style="display: flex; justify-content: space-between"><div><h1>${esc(d.seller.name)}</h1>${esc(d.seller.address)}</div><div class="right"><h1>INVOICE</h1>No. <span class="mono">${d.invoiceNumber}</span><br>Date: ${date(d.invoiceDate, 2)}</div></div>`
      : `<h1>COMMERCIAL INVOICE</h1><table style="margin-top: 8px"><tr><th>Invoice no.</th><th>Date</th><th>Currency</th><th>Terms of delivery</th></tr><tr><td class="mono">${d.invoiceNumber}</td><td>${date(d.invoiceDate, d.layout)}</td><td>${d.currency}</td><td>${d.incoterm}</td></tr></table>`;
  return page(`${head}
    <div class="grid" style="margin-top: 10px">${d.layout === 1 ? '' : party('Seller / Exporter', d.seller)}${party('Buyer', d.buyer)}${d.layout === 1 ? `<div class="box"><span class="label">Terms</span>${d.incoterm} · ${d.currency}</div>` : ''}</div>
    ${shipping(d)}
    <table style="margin-top: 10px"><tr><th>Description of goods</th><th>HS code</th><th>Quantity</th><th>Unit price</th><th>Amount</th><th>Origin</th></tr>${rows}${totals}</table>
    <p>Packages: ${d.packagesTotal} · Gross weight: ${fmt(d.grossWeightKg, 1)} kg${d.netWeightKg === null ? '' : ` · Net weight: ${fmt(d.netWeightKg, 1)} kg`}</p>
    <p class="muted">We certify that this invoice is true and correct.</p>`);
}

// ---------- Packing lists ----------

function packingList(d: PackingList): string {
  const rows = d.packages
    .map(
      (p) =>
        `<tr><td>${p.marks}</td><td>${p.count} ${p.type}</td><td class="right">${fmt(p.netWeightKg, d.layout ? 0 : 1)}</td><td class="right">${fmt(p.grossWeightKg, d.layout ? 0 : 1)}</td></tr>`,
    )
    .join('');
  if (d.layout === 1) {
    return page(`<h1>PACKING LIST</h1><div style="line-height: 1.8; margin-top: 10px">
      EXPORTER: ${esc(d.shipper.name.toUpperCase())}<br>BUYER: ${esc(d.consignee.name.toUpperCase())}<br>
      REF: ${d.reference} · DATE: ${date(d.date, 1)}<br>
      ${d.totals.packages} ${d.packages[0]!.type} · ${esc(d.goodsDescription.toUpperCase())}<br>
      NET WEIGHT: ${fmt(d.totals.netWeightKg, 0)} KGS<br>GROSS WEIGHT: ${fmt(d.totals.grossWeightKg, 0)} KGS<br>
      ${d.totals.volumeCbm === null ? '' : `VOLUME: ${fmt(d.totals.volumeCbm, 2)} CBM<br>`}
      CONTAINER: ${d.containerNumbers.join(', ')} · SEAL: ${d.sealNumbers.join(', ')}${d.ports ? `<br>PORT OF LOADING: ${esc(d.ports.portOfLoading.toUpperCase())} · PORT OF DISCHARGE: ${esc(d.ports.portOfDischarge.toUpperCase())}` : ''}</div>
      <table style="margin-top: 10px"><tr><th>Marks</th><th>Packages</th><th>Net kg</th><th>Gross kg</th></tr>${rows}</table>`);
  }
  return page(`<h1>PACKING LIST</h1><div class="muted">Ref. ${d.reference} · ${date(d.date, 0)}</div>
    <div class="grid" style="margin-top: 10px">${party('Shipper', d.shipper)}${party('Consignee', d.consignee)}</div>
    <p>Goods: ${esc(d.goodsDescription)} · Containers: ${d.containerNumbers.map((c, i) => `${c} (seal ${d.sealNumbers[i]})`).join(', ')}</p>
    ${d.ports ? `<p>From ${esc(d.ports.portOfLoading)} to ${esc(d.ports.portOfDischarge)}</p>` : ''}
    <table><tr><th>Marks and numbers</th><th>Packages</th><th>Net weight (kg)</th><th>Gross weight (kg)</th></tr>${rows}
    <tr><td><strong>TOTAL</strong></td><td><strong>${d.totals.packages}</strong></td><td class="right"><strong>${fmt(d.totals.netWeightKg, 1)}</strong></td><td class="right"><strong>${fmt(d.totals.grossWeightKg, 1)}</strong></td></tr></table>
    ${d.totals.volumeCbm === null ? '' : `<p>Total volume: ${fmt(d.totals.volumeCbm, 3)} CBM</p>`}`);
}

// ---------- Certificates of origin ----------

function certificateOfOrigin(d: CertificateOfOrigin): string {
  if (d.language === 'ar') {
    return page(
      `<h1>شهادة منشأ</h1><div class="muted">CERTIFICATE OF ORIGIN · ${esc(d.issuingBody)}</div>
      <table style="margin-top: 10px"><tr><th>رقم الشهادة</th><th>تاريخ الإصدار</th><th>بلد المنشأ</th></tr>
      <tr><td class="mono">${d.certificateNumber}</td><td>${toArabicDigits(date(d.issueDate, 1))}</td><td>${d.countryOfOrigin}</td></tr></table>
      <div class="grid" style="margin-top: 10px">${party('المصدر', d.exporter)}${party('المرسل إليه', d.consignee)}</div>
      <p>وسيلة النقل: ${esc(d.transportDetails)}</p>
      <table><tr><th>وصف البضاعة</th><th>رمز النظام المنسق</th><th>الكمية</th><th>الوزن القائم</th></tr>
      ${d.goods.map((g) => `<tr><td>${esc(g.description)}</td><td>${g.hsCode}</td><td>${esc(g.quantity)}</td><td>${toArabicDigits(fmt(g.grossWeightKg, 0))} كغ</td></tr>`).join('')}</table>
      <p>مرجع الفاتورة: ${d.invoiceReference}</p><div class="stamp">ختم الغرفة</div>`,
      { rtl: true },
    );
  }
  return page(`<h1>CERTIFICATE OF ORIGIN</h1><div class="muted">${esc(d.issuingBody)} · No. <span class="mono">${d.certificateNumber}</span></div>
    <div class="grid" style="margin-top: 10px">${party('Exporter', d.exporter)}${party('Consignee', d.consignee)}</div>
    <p>Country of origin: <strong>${d.countryOfOrigin}</strong> · Transport: ${esc(d.transportDetails)}</p>
    <table><tr><th>Description of goods</th><th>HS code</th><th>Quantity</th><th>Gross weight</th></tr>
    ${d.goods.map((g) => `<tr><td>${esc(g.description)}</td><td>${g.hsCode}</td><td>${esc(g.quantity)}</td><td class="right">${fmt(g.grossWeightKg, 0)} kg</td></tr>`).join('')}</table>
    <p>Invoice reference: ${d.invoiceReference} · Issued ${date(d.issueDate, 2)}</p><div class="stamp">CHAMBER STAMP</div>`);
}

// ---------- Arrival notices and delivery orders ----------

function arrivalNotice(d: ArrivalNotice): string {
  return page(`<h1>ARRIVAL NOTICE</h1><div class="muted">${esc(d.carrier)}</div>
    <table style="margin-top: 10px"><tr><th>B/L No.</th><th>Vessel / Voyage</th><th>ETA</th><th>Port of discharge</th><th>Free time</th></tr>
    <tr><td class="mono">${d.blNumber}</td><td>${d.vessel} / ${d.voyage}</td><td>${date(d.eta, 2)}</td><td>${esc(d.portOfDischarge)}</td><td>${d.freeTimeDays} days</td></tr></table>
    <div class="grid" style="margin-top: 10px">${party('Consignee', d.consignee)}<div class="box"><span class="label">Note</span>Please present the original B/L or arrange telex release.</div></div>
    <table style="margin-top: 10px"><tr><th>Container</th><th>Seal</th><th>Type</th><th>Packages</th><th>Gross weight</th></tr>
    ${d.containers.map((c) => `<tr><td class="mono">${c.number}</td><td>${c.seal}</td><td>${c.type}</td><td class="right">${c.packages}</td><td class="right">${fmt(c.grossWeightKg, 1)} KGS</td></tr>`).join('')}</table>
    <table style="margin-top: 10px"><tr><th>Charge</th><th>Amount</th></tr>${d.charges.map((c) => `<tr><td>${esc(c.description)}</td><td class="right">${c.currency} ${fmt(c.amount)}</td></tr>`).join('')}</table>`);
}

function deliveryOrder(d: DeliveryOrder): string {
  return page(`<h1>DELIVERY ORDER</h1><div class="muted">${esc(d.releasingParty)}</div>
    <table style="margin-top: 10px"><tr><th>D/O No.</th><th>B/L No.</th><th>Valid until</th></tr>
    <tr><td class="mono">${d.doNumber}</td><td class="mono">${d.blNumber}</td><td>${date(d.validUntil, 2)}</td></tr></table>
    <p>Please deliver to <strong>${esc(d.issuedTo)}</strong> or their agents the following containers:</p>
    <ul>${d.containers.map((c) => `<li class="mono">${c}</li>`).join('')}</ul>
    <p class="muted">Released by ${esc(d.releasingParty)}. This order is void after the date above.</p>`);
}

export function renderHtml(d: ShippingDocument): string {
  switch (d.kind) {
    case 'bill_of_lading':
      return billOfLading(d);
    case 'air_waybill':
      return airWaybill(d);
    case 'commercial_invoice':
      return commercialInvoice(d);
    case 'packing_list':
      return packingList(d);
    case 'certificate_of_origin':
      return certificateOfOrigin(d);
    case 'arrival_notice':
      return arrivalNotice(d);
    case 'delivery_order':
      return deliveryOrder(d);
  }
}
