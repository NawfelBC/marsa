// The fourth East Africa partner's rate for RR-1001 (09 §3.3 scenario 6), as the PDF quotation a partner
// attaches. USD 2,760 door to door beats the best of the three earlier replies (USD 2,840).

export const RIFT_VALLEY_RATE = {
  partner: 'Rift Valley Forwarders Ltd',
  address: 'Kenyatta Avenue 14, Nakuru, Kenya',
  email: 'rates@riftvalleyforwarders.example',
  quotationNumber: 'RVF-Q-26-1187',
  date: '27 October 2026',
  validUntil: '30 November 2026',
  yourRef: 'RR-1001',
  lane: 'Jebel Ali, UAE → Nairobi, Kenya (door delivery)',
  equipment: '1 × 40HC, foodstuff (non-hazardous)',
  transitDays: 23,
  currency: 'USD',
  lines: [
    { description: 'Ocean freight Jebel Ali → Mombasa', basis: 'per container', amount: 1_480 },
    { description: 'Mombasa port charges and customs clearance', basis: 'per container', amount: 420 },
    { description: 'Trucking Mombasa → Nairobi door', basis: 'per container', amount: 860 },
  ],
  total: 2_760,
  conditions: [
    'Subject to equipment and space availability at the time of booking.',
    'Duties, taxes and inspection fees excluded.',
    '14 days free time at destination; demurrage as per line tariff thereafter.',
  ],
};

const usd = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function renderPartnerRateHtml(r = RIFT_VALLEY_RATE): string {
  const rows = r.lines
    .map((l) => `<tr><td>${l.description}</td><td>${l.basis}</td><td class="r">${usd(l.amount)}</td></tr>`)
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
    body { font-family: Arial, sans-serif; font-size: 12px; color: #222; padding: 40px 48px; }
    h1 { font-size: 20px; margin: 0 0 4px; letter-spacing: 1px; }
    .head { display: flex; justify-content: space-between; border-bottom: 2px solid #1f4e3d; padding-bottom: 12px; }
    .muted { color: #666; }
    .box { border: 1px solid #ccc; padding: 10px 12px; margin: 16px 0; line-height: 1.6; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border-bottom: 1px solid #ddd; padding: 7px 6px; text-align: left; }
    th { background: #eef3f0; }
    .r { text-align: right; }
    ul { padding-left: 18px; line-height: 1.6; }
  </style></head><body>
    <div class="head"><div><h1>RATE QUOTATION</h1><div class="muted">${r.partner}<br>${r.address}<br>${r.email}</div></div>
    <div class="r">Quotation no. <strong>${r.quotationNumber}</strong><br>Date ${r.date}<br>Your ref ${r.yourRef}<br>Valid until ${r.validUntil}</div></div>
    <div class="box"><strong>To:</strong> Khaleej Cargo Services LLC, Dubai<br><strong>Routing:</strong> ${r.lane}<br><strong>Equipment:</strong> ${r.equipment}<br><strong>Transit time:</strong> ${r.transitDays} days door to door</div>
    <table><tr><th>Description</th><th>Basis</th><th class="r">Amount ${r.currency}</th></tr>${rows}
    <tr><td colspan="2" class="r"><strong>TOTAL ALL-IN ${r.currency}</strong></td><td class="r"><strong>${usd(r.total)}</strong></td></tr></table>
    <p><strong>Conditions</strong></p><ul>${r.conditions.map((c) => `<li>${c}</li>`).join('')}</ul>
    <p class="muted">Peter Mwangi · Pricing · Rift Valley Forwarders Ltd</p>
  </body></html>`;
}
