import { DEMO_ORGANIZATIONS, type DemoOrganization } from './identity';
import { PROCUREMENT_SUPPLIER_KEYS, PROCUREMENT_SUPPLIERS } from './procurement';

// Background organizations (09 §1.6): fixed lists, so names never change between seeds. Every name is
// fictional; real carrier names appear only as carriers, as is normal in the industry (no logos).

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 20);

const customer = (
  name: string,
  city: string,
  terms: 30 | 45 | 60,
  tags: string[],
  extra: Partial<DemoOrganization> = {},
): DemoOrganization => ({
  key: `c_${slug(name)}`,
  name,
  kind: 'customer',
  country: 'AE',
  city,
  emails: [`logistics@${slug(name)}.example`],
  paymentTermsDays: terms,
  tags,
  ...extra,
});

/** 19 generated customers; with the 11 named ones that makes 30 (09 §1.6). */
const GENERATED_CUSTOMERS: DemoOrganization[] = [
  customer('Crescent Auto Parts', 'Dubai', 45, ['automotive parts']),
  customer('Marina Foodstuff Trading', 'Dubai', 30, ['foodstuff']),
  customer('Sahara Electronics', 'Dubai', 45, ['electronics']),
  customer('Palm Furniture Gallery', 'Dubai', 60, ['furniture']),
  customer('Emirates Medical Devices', 'Abu Dhabi', 45, ['medical'], {
    flags: { requiresLegalisedDocs: true },
  }),
  // A key account the owner follows up personally (02 §3.11: skipped by the Credit Controller, listed in reports).
  customer('Golden Sands Textiles', 'Sharjah', 30, ['textiles'], { flags: { noAutoReminders: true } }),
  customer('Arabian Building Supplies', 'Abu Dhabi', 60, ['building materials']),
  customer('Corniche Cosmetics', 'Dubai', 30, ['cosmetics']),
  customer('Falcon Tyres Trading', 'Sharjah', 45, ['automotive parts']),
  customer('Al Barsha Spices', 'Dubai', 30, ['foodstuff'], { flags: { requiresCertificateOfOrigin: true } }),
  customer('Delta Home Appliances', 'Dubai', 45, ['electronics']),
  customer('Jumeirah Interiors', 'Dubai', 60, ['furniture']),
  customer('Oryx Industrial Equipment', 'Ajman', 60, ['building materials']),
  customer('Lulu Garment Factory', 'Ras Al Khaimah', 30, ['textiles']),
  customer('Fresh Valley Produce', 'Dubai', 30, ['foodstuff'], {
    flags: { requiresCertificateOfOrigin: true },
  }),
  customer('Dune Pharma Distribution', 'Dubai', 45, ['medical']),
  customer('Skyline Lighting', 'Dubai', 45, ['electronics']),
  customer('Al Khor Motors Spares', 'Sharjah', 45, ['automotive parts']),
  customer('Pearl Gulf Perfumes', 'Dubai', 30, ['cosmetics']),
];

// One contact per generated customer (two for the first twelve), each with a WhatsApp number, so the
// Customer Service Officer's 38 chats today come from real contacts (09 §1.5).
const CONTACT_NAMES = [
  ['Karim Haddad', 'Anita Joseph'],
  ['Mohammed Farouk', 'Sunil Pillai'],
  ['Grace Liu', 'Ahmed Saleh'],
  ['Rania Aziz', 'Vikram Rao'],
  ['Dr. Huda Khalil', 'Ben Carter'],
  ['Fatima Noor', 'Arjun Das'],
  ['Tariq Hussain', 'Maria Santos'],
  ['Layla Ibrahim', 'Joseph Abraham'],
  ['Hamad Al Suwaidi', 'Kavitha Raman'],
  ['Zainab Qureshi', 'Rahul Verma'],
  ['Elena Petrova', 'Yousef Darwish'],
  ['Sami Nasser', 'Deepa Iyer'],
  ['Noura Al Ali'],
  ['Anil Kumar'],
  ['Hessa Al Mazrouei'],
  ['Pradeep Shetty'],
  ['Marwan Khoury'],
  ['Imran Patel'],
  ['Salma Rashid'],
];

GENERATED_CUSTOMERS.forEach((c, i) => {
  const domain = c.emails![0]!.split('@')[1]!;
  c.contacts = CONTACT_NAMES[i]!.map((name, j) => ({
    name,
    email:
      j === 0
        ? c.emails![0]!
        : `${name
            .toLowerCase()
            .replace(/[^a-z]+/g, '.')
            .replace(/^\.|\.$/g, '')}@${domain}`,
    whatsappPhone: `+97150${j === 0 ? 31 : 32}${String(100 + i).padStart(5, '0')}`,
  }));
});

const overseas = (
  name: string,
  kind: 'shipper' | 'consignee',
  country: string,
  city: string,
): DemoOrganization => ({
  key: `o_${slug(name)}`,
  name,
  kind,
  country,
  city,
  emails: [`export@${slug(name)}.example`],
});

/** Overseas shippers and consignees (~40 with the named ones). */
const GENERATED_OVERSEAS: DemoOrganization[] = [
  overseas('Shanghai Brightway Manufacturing', 'shipper', 'CN', 'Shanghai'),
  overseas('Shenzhen Lumen Tech Co.', 'shipper', 'CN', 'Shenzhen'),
  overseas('Ningbo Oriental Furniture', 'shipper', 'CN', 'Ningbo'),
  overseas('Guangzhou Silk Road Textiles', 'shipper', 'CN', 'Guangzhou'),
  overseas('Qingdao Steelmark Ltd', 'shipper', 'CN', 'Qingdao'),
  overseas('Xiamen Coastal Ceramics', 'shipper', 'CN', 'Xiamen'),
  overseas('Mumbai Spice Exporters', 'shipper', 'IN', 'Mumbai'),
  overseas('Chennai Auto Components', 'shipper', 'IN', 'Chennai'),
  overseas('Ahmedabad Cotton Mills', 'shipper', 'IN', 'Ahmedabad'),
  overseas('Santos Fresh Fruit Exports', 'shipper', 'BR', 'Santos'),
  overseas('Sao Paulo Meat Packers', 'shipper', 'BR', 'Sao Paulo'),
  overseas('Hamburg Precision Tools GmbH', 'shipper', 'DE', 'Hamburg'),
  overseas('Milano Design Furniture', 'shipper', 'IT', 'Milan'),
  overseas('Istanbul Home Textiles', 'shipper', 'TR', 'Istanbul'),
  overseas('Bursa Auto Parts', 'shipper', 'TR', 'Bursa'),
  overseas('Ho Chi Minh Garments', 'shipper', 'VN', 'Ho Chi Minh City'),
  overseas('Bangkok Rice Traders', 'shipper', 'TH', 'Bangkok'),
  overseas('Karachi Leather Works', 'shipper', 'PK', 'Karachi'),
  overseas('Seoul Electro Parts', 'shipper', 'KR', 'Seoul'),
  overseas('Osaka Medical Instruments', 'shipper', 'JP', 'Osaka'),
  overseas('Nairobi Office Interiors', 'consignee', 'KE', 'Nairobi'),
  overseas('Mombasa Retail Supplies', 'consignee', 'KE', 'Mombasa'),
  overseas('Dar Builders Supply', 'consignee', 'TZ', 'Dar es Salaam'),
  overseas('Almaty Beauty House', 'consignee', 'KZ', 'Almaty'),
  overseas('Tashkent Electronics Mall', 'consignee', 'UZ', 'Tashkent'),
  overseas('Riyadh Fashion Outlets', 'consignee', 'SA', 'Riyadh'),
  overseas('Dammam Steel Fabricators', 'consignee', 'SA', 'Dammam'),
  overseas('Jeddah Food Distributors', 'consignee', 'SA', 'Jeddah'),
  overseas('Muscat Trading House', 'consignee', 'OM', 'Muscat'),
  overseas('Doha Furnishings', 'consignee', 'QA', 'Doha'),
  overseas('Manama Auto Centre', 'consignee', 'BH', 'Manama'),
  overseas('Kuwait Medical Store', 'consignee', 'KW', 'Kuwait City'),
  overseas('Frankfurt Machinery Imports', 'consignee', 'DE', 'Frankfurt'),
  overseas('Mundra Industrial Traders', 'consignee', 'IN', 'Mundra'),
  overseas('Nhava Sheva Imports', 'consignee', 'IN', 'Navi Mumbai'),
  overseas('Lagos Consumer Goods', 'consignee', 'NG', 'Lagos'),
  overseas('Kampala Hardware', 'consignee', 'UG', 'Kampala'),
  overseas('Baku Home Centre', 'consignee', 'AZ', 'Baku'),
];

const carrier = (key: string, name: string, country: string): DemoOrganization => ({
  key,
  name,
  kind: 'carrier',
  country,
});

/** Carriers not already named (10 with MSC, Lufthansa, Qatar Airways and Emirates SkyCargo). */
const GENERATED_CARRIERS: DemoOrganization[] = [
  carrier('maersk', 'Maersk', 'DK'),
  carrier('cma_cgm', 'CMA CGM', 'FR'),
  carrier('hapag', 'Hapag-Lloyd', 'DE'),
  carrier('one', 'ONE', 'SG'),
  carrier('turkish', 'Turkish Cargo', 'TR'),
  { ...carrier('al_sahra', 'Al Sahra Transport', 'AE'), roles: ['supplier'], city: 'Dubai' },
];

const partner = (
  key: string,
  name: string,
  country: string,
  city: string,
  tags: string[],
): DemoOrganization => ({
  key,
  name,
  kind: 'partner_agent',
  country,
  city,
  emails: [`rates@${slug(name)}.example`],
  tags,
});

/** Partner agents: Sino Bridge (named) + 14 (4 in East Africa for the Nairobi request). */
const GENERATED_PARTNERS: DemoOrganization[] = [
  partner('ea_nairobi', 'Nairobi Freight Partners', 'KE', 'Nairobi', ['east_africa']),
  partner('ea_kilima', 'Kilima Logistics', 'KE', 'Nairobi', ['east_africa']),
  partner('ea_rift', 'Rift Valley Forwarders', 'KE', 'Nakuru', ['east_africa']),
  partner('ea_mombasa', 'Mombasa Link Cargo', 'KE', 'Mombasa', ['east_africa']),
  partner('eu_hamburg', 'Hanse Forwarding GmbH', 'DE', 'Hamburg', ['europe']),
  partner('eu_rotterdam', 'Maas Cargo Partners', 'NL', 'Rotterdam', ['europe']),
  partner('in_nhava', 'Western Ghats Logistics', 'IN', 'Navi Mumbai', ['india']),
  partner('in_mundra', 'Kutch Shipping Agency', 'IN', 'Mundra', ['india']),
  partner('ca_almaty', 'Steppe Trans Logistics', 'KZ', 'Almaty', ['central_asia']),
  partner('ca_tashkent', 'Silk Route Cargo Link', 'UZ', 'Tashkent', ['central_asia']),
  partner('ksa_riyadh', 'Najd Express Freight', 'SA', 'Riyadh', ['ksa']),
  partner('ksa_dammam', 'Eastern Province Port Agency', 'SA', 'Dammam', ['ksa']),
  partner('cn_shenzhen', 'Pearl River Pacific Logistics', 'CN', 'Shenzhen', ['asia']),
  partner('br_santos', 'Atlantico Agency Santos', 'BR', 'Santos', ['latam']),
];

const supplier = (
  key: string,
  name: string,
  city: string,
  trn: string,
  tags: string[],
): DemoOrganization => ({
  key,
  name,
  kind: 'supplier',
  country: 'AE',
  city,
  trn,
  emails: [`accounts@${slug(name)}.example`],
  tags,
});

/** Local suppliers billing the forwarder (truckers, brokers, warehouses). */
const GENERATED_SUPPLIERS: DemoOrganization[] = [
  supplier('s_falcon_haul', 'Falcon Haulage', 'Dubai', '100345678900003', ['trucking']),
  supplier('s_creek_customs', 'Creek Customs Brokers', 'Dubai', '100398765400003', ['customs']),
  supplier('s_jafza_store', 'JAFZA Storage Solutions', 'Jebel Ali', '100412345600003', ['warehouse']),
  supplier('s_rak_trans', 'RAK Transport Co.', 'Ras Al Khaimah', '100423456700003', ['trucking']),
  supplier('s_dxb_air', 'DXB Air Handling', 'Dubai', '100434567800003', ['handling']),
  supplier('s_shj_clear', 'Sharjah Clearing Agency', 'Sharjah', '100445678900003', ['customs']),
  supplier('s_coldchain', 'Gulf Cold Chain', 'Dubai', '100456789000003', ['warehouse', 'reefer']),
  supplier('s_border', 'Batha Border Services', 'Ghuwaifat', '100467890100003', ['customs', 'road']),
  // The rest of the 63 suppliers billing in October (09 §1.6): truckers, brokers, warehouses and services.
  supplier('s_sahel_trucking', 'Sahel Trucking', 'Dubai', '100510471100003', ['trucking']),
  supplier('s_mirdif_movers', 'Mirdif Cargo Movers', 'Dubai', '100511471113703', ['trucking']),
  supplier('s_hatta_road', 'Hatta Road Carriers', 'Dubai', '100512471127403', ['trucking']),
  supplier('s_khor_fakkan', 'Khor Fakkan Haulage', 'Khor Fakkan', '100513471141103', ['trucking']),
  supplier('s_ajman_lift', 'Ajman Heavy Lift', 'Ajman', '100514471154803', ['trucking']),
  supplier('s_fujairah_link', 'Fujairah Port Link', 'Fujairah', '100515471168503', ['trucking']),
  supplier('s_liwa_transport', 'Liwa Transport', 'Abu Dhabi', '100516471182203', ['trucking']),
  supplier('s_musaffah_fleet', 'Musaffah Fleet Services', 'Abu Dhabi', '100517471195903', ['trucking']),
  supplier('s_alain_express', 'Al Ain Express Cargo', 'Al Ain', '100518471209603', ['trucking']),
  supplier('s_dhow_wharf', 'Dhow Wharf Logistics', 'Dubai', '100519471223303', ['trucking']),
  supplier('s_deira_customs', 'Deira Customs Services', 'Dubai', '100520471237003', ['customs']),
  supplier('s_portrashid_clear', 'Port Rashid Clearing', 'Dubai', '100521471250703', ['customs']),
  supplier('s_khalifa_brokers', 'Khalifa Port Brokers', 'Abu Dhabi', '100522471264403', ['customs']),
  supplier('s_dwc_clear', 'DWC Clearance Centre', 'Dubai', '100523471278103', ['customs']),
  supplier('s_hamriyah_customs', 'Hamriyah Customs Agency', 'Sharjah', '100524471291803', ['customs']),
  supplier('s_silicon_store', 'Silicon Oasis Storage', 'Dubai', '100525471305503', ['warehouse']),
  supplier('s_kizad_wh', 'KIZAD Warehousing', 'Abu Dhabi', '100526471319203', ['warehouse']),
  supplier('s_alqusais_wh', 'Al Qusais Warehouse Co.', 'Dubai', '100527471332903', ['warehouse']),
  supplier('s_techno_store', 'Technopark Storage', 'Dubai', '100528471346603', ['warehouse']),
  supplier('s_saif_zone', 'SAIF Zone Logistics Park', 'Sharjah', '100529471360303', ['warehouse']),
  supplier('s_pallet_pro', 'Pallet Pro Packaging', 'Dubai', '100530471374003', ['packing']),
  supplier('s_crate_works', 'Emirates Crate Works', 'Sharjah', '100531471387703', ['packing']),
  supplier('s_secure_seal', 'Secure Seal Supplies', 'Dubai', '100532471401403', ['packing']),
  supplier('s_ramp_air', 'Ramp Air Services', 'Dubai', '100533471415103', ['handling']),
  supplier('s_dnata_ground', 'Desert Ground Handling', 'Dubai', '100534471428803', ['handling']),
  supplier('s_auh_cargo', 'Capital Air Cargo Handling', 'Abu Dhabi', '100535471442503', ['handling']),
  supplier('s_gulf_survey', 'Gulf Marine Surveyors', 'Dubai', '100536471456203', ['survey']),
  supplier('s_cargo_insure', 'Arabian Cargo Insurance Brokers', 'Dubai', '100537471469903', ['insurance']),
  supplier('s_lashing', 'Jebel Ali Lashing Services', 'Jebel Ali', '100538471483603', ['stevedoring']),
  supplier('s_container_rep', 'Container Repair Gulf', 'Jebel Ali', '100539471497303', ['depot']),
  supplier('s_empty_depot', 'Al Mina Empty Depot', 'Dubai', '100540471511003', ['depot']),
  supplier('s_reefer_plug', 'Reefer Plug Services', 'Jebel Ali', '100541471524703', ['reefer']),
  supplier('s_fumigate', 'Emirates Fumigation Services', 'Sharjah', '100542471538403', ['fumigation']),
  supplier('s_courier_docs', 'Rapid Docs Courier', 'Dubai', '100543471552103', ['courier']),
  supplier('s_gen_set', 'Gulf Genset Rentals', 'Jebel Ali', '100544471565803', ['reefer']),
];

/** Every demo organization: the named ones first, then the background. */
export const ALL_DEMO_ORGANIZATIONS: DemoOrganization[] = [
  ...DEMO_ORGANIZATIONS,
  ...GENERATED_CUSTOMERS,
  ...GENERATED_OVERSEAS,
  ...GENERATED_CARRIERS,
  ...GENERATED_PARTNERS,
  ...GENERATED_SUPPLIERS,
  ...PROCUREMENT_SUPPLIERS,
];

/** Organisations that send supplier invoices: local suppliers and the overseas partner agents (63). */
export const INVOICING_SUPPLIER_KEYS = ALL_DEMO_ORGANIZATIONS.filter(
  // The rate procurement suppliers (M15) only quote: the seeded invoices and their numbers stay as they were.
  (o) =>
    (o.kind === 'supplier' || o.kind === 'partner_agent' || o.roles?.includes('supplier')) &&
    !PROCUREMENT_SUPPLIER_KEYS.includes(o.key),
).map((o) => o.key);

export const BACKGROUND_CUSTOMER_KEYS = [
  ...DEMO_ORGANIZATIONS.filter((o) => o.kind === 'customer').map((o) => o.key),
  ...GENERATED_CUSTOMERS.map((o) => o.key),
];
/** Customers the background shipments go to: not the three who stopped shipping (09 §1.5). */
export const SHIPPING_CUSTOMER_KEYS = BACKGROUND_CUSTOMER_KEYS.filter(
  (k) => !['al_fajr', 'oasis', 'pearl'].includes(k),
);
export const BACKGROUND_SHIPPER_KEYS = GENERATED_OVERSEAS.filter((o) => o.kind === 'shipper').map(
  (o) => o.key,
);
export const BACKGROUND_CONSIGNEE_KEYS = GENERATED_OVERSEAS.filter((o) => o.kind === 'consignee').map(
  (o) => o.key,
);
