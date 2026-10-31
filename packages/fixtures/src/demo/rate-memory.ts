// The demo company's rate memory (M14, 09 §1.6): prices read from its past emails, about 40, as a
// "Past emails (90 days)" import finished three days before the anchor would have left them. Days are
// relative to the anchor so a shifted demo keeps them fresh. One of them is the Q-1197 scenario's: Pearl
// River Pacific's USD 2,960 per 40HC Shekou → Khor Fakkan, emailed 12 days before the anchor, on a lane no
// rate sheet covers (after Hormuz, cargo for Dubai is routed to Khor Fakkan).

export interface DemoObservation {
  /** Days before the anchor the email was sent. */
  daysAgo: number;
  kind: 'sold' | 'bought';
  /** The organization (fixtures key) the price is from (bought) or was sent to (sold). */
  party: string;
  mode: 'air' | 'sea_fcl' | 'sea_lcl' | 'road';
  origin: [code: string, text: string];
  destination: [code: string, text: string];
  unit: 'per_kg' | 'per_wm' | 'per_20' | 'per_40' | 'per_40hc' | 'per_shipment';
  equipment: string | null;
  /** Major units. */
  price: number;
  currency: string;
  /** Days after the anchor the price is valid to, or null when the email gave none. */
  validToDays: number | null;
  sourceKind: 'sent_quote_email' | 'partner_reply' | 'carrier_offer';
  /** Below "accepted": shown with "Low confidence", never used. */
  confidence?: number;
  /** The quote number in a sent quote's subject. */
  quote?: string;
}

const FCL = (e: '20GP' | '40GP' | '40HC') =>
  ({ unit: e === '20GP' ? 'per_20' : e === '40GP' ? 'per_40' : 'per_40hc', equipment: e }) as const;
const AIR = { unit: 'per_kg', equipment: null } as const;
const LCL = { unit: 'per_wm', equipment: null } as const;
const TRUCK = { unit: 'per_shipment', equipment: null } as const;

export const Q1197_OBSERVATION: DemoObservation = {
  daysAgo: 12,
  kind: 'bought',
  party: 'p_cn_shenzhen',
  mode: 'sea_fcl',
  origin: ['CNSHK', 'Shekou'],
  destination: ['AEKLF', 'Khor Fakkan'],
  ...FCL('40HC'),
  price: 2960,
  currency: 'USD',
  validToDays: 14,
  sourceKind: 'partner_reply',
};

export const DEMO_RATE_MEMORY: DemoObservation[] = [
  Q1197_OBSERVATION,
  { daysAgo: 40, kind: 'bought', party: 'p_cn_shenzhen', mode: 'sea_fcl', origin: ['CNSHK', 'Shekou'], destination: ['AEKLF', 'Khor Fakkan'], ...FCL('40HC'), price: 3080, currency: 'USD', validToDays: -10, sourceKind: 'partner_reply' },
  { daysAgo: 12, kind: 'bought', party: 'p_cn_shenzhen', mode: 'sea_fcl', origin: ['CNSHK', 'Shekou'], destination: ['AEKLF', 'Khor Fakkan'], ...FCL('20GP'), price: 1780, currency: 'USD', validToDays: 14, sourceKind: 'partner_reply' },
  { daysAgo: 20, kind: 'bought', party: 'p_in_nhava', mode: 'sea_fcl', origin: ['INNSA', 'Nhava Sheva'], destination: ['AEKLF', 'Khor Fakkan'], ...FCL('20GP'), price: 520, currency: 'USD', validToDays: 5, sourceKind: 'partner_reply' },
  { daysAgo: 20, kind: 'bought', party: 'p_in_nhava', mode: 'sea_fcl', origin: ['INNSA', 'Nhava Sheva'], destination: ['AEKLF', 'Khor Fakkan'], ...FCL('40HC'), price: 880, currency: 'USD', validToDays: 5, sourceKind: 'partner_reply' },
  { daysAgo: 33, kind: 'bought', party: 'p_eu_hamburg', mode: 'sea_fcl', origin: ['DEHAM', 'Hamburg'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 1850, currency: 'EUR', validToDays: -3, sourceKind: 'partner_reply' },
  { daysAgo: 9, kind: 'bought', party: 'p_eu_rotterdam', mode: 'sea_fcl', origin: ['NLRTM', 'Rotterdam'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 1790, currency: 'EUR', validToDays: 21, sourceKind: 'partner_reply' },
  { daysAgo: 6, kind: 'bought', party: 'p_ksa_riyadh', mode: 'road', origin: ['AEJEA', 'Jebel Ali'], destination: ['SARUH', 'Riyadh'], ...TRUCK, price: 4300, currency: 'AED', validToDays: 24, sourceKind: 'partner_reply' },
  { daysAgo: 27, kind: 'bought', party: 'p_ksa_riyadh', mode: 'road', origin: ['AEJEA', 'Jebel Ali'], destination: ['SARUH', 'Riyadh'], ...TRUCK, price: 4450, currency: 'AED', validToDays: null, sourceKind: 'partner_reply' },
  { daysAgo: 4, kind: 'bought', party: 'p_ksa_dammam', mode: 'sea_lcl', origin: ['AEJEA', 'Jebel Ali'], destination: ['SADMM', 'Dammam'], ...LCL, price: 40, currency: 'USD', validToDays: 26, sourceKind: 'carrier_offer' },
  { daysAgo: 18, kind: 'bought', party: 'p_ksa_dammam', mode: 'sea_lcl', origin: ['AEJEA', 'Jebel Ali'], destination: ['SADMM', 'Dammam'], ...LCL, price: 42, currency: 'USD', validToDays: 12, sourceKind: 'carrier_offer' },
  { daysAgo: 15, kind: 'bought', party: 'p_ca_almaty', mode: 'air', origin: ['AEDXB', 'Dubai (DXB)'], destination: ['KZALA', 'Almaty'], ...AIR, price: 3.2, currency: 'USD', validToDays: 15, sourceKind: 'partner_reply' },
  { daysAgo: 44, kind: 'bought', party: 'p_ca_tashkent', mode: 'air', origin: ['AEDXB', 'Dubai (DXB)'], destination: ['UZTAS', 'Tashkent'], ...AIR, price: 3.45, currency: 'USD', validToDays: -14, sourceKind: 'partner_reply' },
  { daysAgo: 11, kind: 'bought', party: 'k_one', mode: 'sea_fcl', origin: ['CNSHA', 'Shanghai'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 2650, currency: 'USD', validToDays: 4, sourceKind: 'carrier_offer' },
  { daysAgo: 11, kind: 'bought', party: 'k_one', mode: 'sea_fcl', origin: ['CNSHA', 'Shanghai'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('20GP'), price: 1520, currency: 'USD', validToDays: 4, sourceKind: 'carrier_offer' },
  { daysAgo: 8, kind: 'bought', party: 'k_turkish', mode: 'air', origin: ['AEDXB', 'Dubai (DXB)'], destination: ['TRIST', 'Istanbul'], ...AIR, price: 7.1, currency: 'AED', validToDays: 23, sourceKind: 'carrier_offer' },
  { daysAgo: 22, kind: 'bought', party: 'p_br_santos', mode: 'sea_fcl', origin: ['BRSSZ', 'Santos'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 3950, currency: 'USD', validToDays: 8, sourceKind: 'partner_reply', confidence: 0.72 },
  { daysAgo: 3, kind: 'bought', party: 'p_ea_mombasa', mode: 'sea_fcl', origin: ['AEJEA', 'Jebel Ali'], destination: ['KEMBA', 'Mombasa'], ...FCL('20GP'), price: 1150, currency: 'USD', validToDays: 27, sourceKind: 'partner_reply' },
  { daysAgo: 36, kind: 'bought', party: 'p_ea_mombasa', mode: 'sea_fcl', origin: ['AEJEA', 'Jebel Ali'], destination: ['KEMBA', 'Mombasa'], ...FCL('20GP'), price: 1210, currency: 'USD', validToDays: null, sourceKind: 'partner_reply' },
  { daysAgo: 14, kind: 'bought', party: 'p_in_mundra', mode: 'sea_fcl', origin: ['INMUN', 'Mundra'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('20GP'), price: 395, currency: 'USD', validToDays: 16, sourceKind: 'partner_reply' },
  { daysAgo: 52, kind: 'bought', party: 'p_eu_hamburg', mode: 'sea_fcl', origin: ['DEHAM', 'Hamburg'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('20GP'), price: 1100, currency: 'EUR', validToDays: -22, sourceKind: 'partner_reply', confidence: 0.64 },
  // Quotes Kanzara sent before Marsa.
  { daysAgo: 13, kind: 'sold', party: 'c_crescent_auto_parts', mode: 'sea_fcl', origin: ['CNSHK', 'Shekou'], destination: ['AEKLF', 'Khor Fakkan'], ...FCL('40HC'), price: 3450, currency: 'USD', validToDays: 1, sourceKind: 'sent_quote_email', quote: 'Q-1171' },
  { daysAgo: 21, kind: 'sold', party: 'c_palm_furniture_gallery', mode: 'sea_fcl', origin: ['CNSHA', 'Shanghai'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 3250, currency: 'USD', validToDays: -7, sourceKind: 'sent_quote_email', quote: 'Q-1158' },
  { daysAgo: 10, kind: 'sold', party: 'c_palm_furniture_gallery', mode: 'sea_fcl', origin: ['CNSHA', 'Shanghai'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 3180, currency: 'USD', validToDays: 4, sourceKind: 'sent_quote_email', quote: 'Q-1176' },
  { daysAgo: 30, kind: 'sold', party: 'c_sahara_electronics', mode: 'air', origin: ['AEDXB', 'Dubai (DXB)'], destination: ['KZALA', 'Almaty'], ...AIR, price: 14.5, currency: 'AED', validToDays: -16, sourceKind: 'sent_quote_email', quote: 'Q-1139' },
  { daysAgo: 16, kind: 'sold', party: 'c_arabian_building_supplies', mode: 'road', origin: ['AEJEA', 'Jebel Ali'], destination: ['SARUH', 'Riyadh'], ...TRUCK, price: 5200, currency: 'AED', validToDays: -2, sourceKind: 'sent_quote_email', quote: 'Q-1166' },
  { daysAgo: 5, kind: 'sold', party: 'c_arabian_building_supplies', mode: 'road', origin: ['AEJEA', 'Jebel Ali'], destination: ['SARUH', 'Riyadh'], ...TRUCK, price: 5100, currency: 'AED', validToDays: 9, sourceKind: 'sent_quote_email', quote: 'Q-1184' },
  { daysAgo: 24, kind: 'sold', party: 'c_marina_foodstuff_trading', mode: 'sea_lcl', origin: ['AEJEA', 'Jebel Ali'], destination: ['SADMM', 'Dammam'], ...LCL, price: 68, currency: 'USD', validToDays: -10, sourceKind: 'sent_quote_email', quote: 'Q-1152' },
  { daysAgo: 7, kind: 'sold', party: 'c_marina_foodstuff_trading', mode: 'sea_lcl', origin: ['AEJEA', 'Jebel Ali'], destination: ['SADMM', 'Dammam'], ...LCL, price: 65, currency: 'USD', validToDays: 7, sourceKind: 'sent_quote_email', quote: 'Q-1180' },
  { daysAgo: 19, kind: 'sold', party: 'c_corniche_cosmetics', mode: 'air', origin: ['AEDXB', 'Dubai (DXB)'], destination: ['TRIST', 'Istanbul'], ...AIR, price: 9.8, currency: 'AED', validToDays: -5, sourceKind: 'sent_quote_email', quote: 'Q-1161' },
  { daysAgo: 26, kind: 'sold', party: 'c_golden_sands_textiles', mode: 'sea_fcl', origin: ['INNSA', 'Nhava Sheva'], destination: ['AEKLF', 'Khor Fakkan'], ...FCL('20GP'), price: 720, currency: 'USD', validToDays: -12, sourceKind: 'sent_quote_email', quote: 'Q-1147' },
  { daysAgo: 12, kind: 'sold', party: 'c_golden_sands_textiles', mode: 'sea_fcl', origin: ['INNSA', 'Nhava Sheva'], destination: ['AEKLF', 'Khor Fakkan'], ...FCL('20GP'), price: 705, currency: 'USD', validToDays: 2, sourceKind: 'sent_quote_email', quote: 'Q-1173' },
  { daysAgo: 35, kind: 'sold', party: 'c_emirates_medical_devices', mode: 'sea_fcl', origin: ['DEHAM', 'Hamburg'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 2390, currency: 'EUR', validToDays: -21, sourceKind: 'sent_quote_email', quote: 'Q-1128' },
  { daysAgo: 9, kind: 'sold', party: 'c_sahara_electronics', mode: 'sea_fcl', origin: ['AEJEA', 'Jebel Ali'], destination: ['KEMBA', 'Mombasa'], ...FCL('20GP'), price: 1480, currency: 'USD', validToDays: 5, sourceKind: 'sent_quote_email', quote: 'Q-1178' },
  { daysAgo: 41, kind: 'sold', party: 'c_crescent_auto_parts', mode: 'sea_fcl', origin: ['BRSSZ', 'Santos'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 4650, currency: 'USD', validToDays: -27, sourceKind: 'sent_quote_email', quote: 'Q-1120' },
  { daysAgo: 17, kind: 'sold', party: 'c_corniche_cosmetics', mode: 'air', origin: ['AEDXB', 'Dubai (DXB)'], destination: ['UZTAS', 'Tashkent'], ...AIR, price: 12.9, currency: 'AED', validToDays: -3, sourceKind: 'sent_quote_email', quote: 'Q-1164' },
  { daysAgo: 28, kind: 'sold', party: 'c_palm_furniture_gallery', mode: 'sea_fcl', origin: ['NLRTM', 'Rotterdam'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('40HC'), price: 2290, currency: 'EUR', validToDays: -14, sourceKind: 'sent_quote_email', quote: 'Q-1143' },
  { daysAgo: 2, kind: 'sold', party: 'c_sahara_electronics', mode: 'air', origin: ['AEDXB', 'Dubai (DXB)'], destination: ['KZALA', 'Almaty'], ...AIR, price: 14.2, currency: 'AED', validToDays: 12, sourceKind: 'sent_quote_email', quote: 'Q-1190' },
  { daysAgo: 23, kind: 'sold', party: 'c_arabian_building_supplies', mode: 'sea_fcl', origin: ['INMUN', 'Mundra'], destination: ['AEJEA', 'Jebel Ali'], ...FCL('20GP'), price: 610, currency: 'USD', validToDays: -9, sourceKind: 'sent_quote_email', quote: 'Q-1154', confidence: 0.7 },
];

/** The import the demo's rate memory came from (Settings › Connections, /ops). */
export const DEMO_IMPORT = {
  filename: 'kanzara-cargo-90d.zip',
  daysAgo: 3,
  messagesRead: 2_412,
  messagesStored: 2_396,
} as const;
