import { DEMO_ORGANIZATIONS, type DemoOrganization } from './identity';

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
  customer('Golden Sands Textiles', 'Sharjah', 30, ['textiles']),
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
];

/** Every demo organization: the named ones first, then the background. */
export const ALL_DEMO_ORGANIZATIONS: DemoOrganization[] = [
  ...DEMO_ORGANIZATIONS,
  ...GENERATED_CUSTOMERS,
  ...GENERATED_OVERSEAS,
  ...GENERATED_CARRIERS,
  ...GENERATED_PARTNERS,
  ...GENERATED_SUPPLIERS,
];

export const BACKGROUND_CUSTOMER_KEYS = [
  ...DEMO_ORGANIZATIONS.filter((o) => o.kind === 'customer').map((o) => o.key),
  ...GENERATED_CUSTOMERS.map((o) => o.key),
];
export const BACKGROUND_SHIPPER_KEYS = GENERATED_OVERSEAS.filter((o) => o.kind === 'shipper').map(
  (o) => o.key,
);
export const BACKGROUND_CONSIGNEE_KEYS = GENERATED_OVERSEAS.filter((o) => o.kind === 'consignee').map(
  (o) => o.key,
);
