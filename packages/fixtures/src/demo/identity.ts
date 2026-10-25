import type { Department, OrganizationKind, Role } from '@marsa/core/enums';

// The demo company and its people (09-demo §1.1–1.2). Every name and domain here is fictional. Before
// walk-in demos, check that no real UAE company uses these names; this is the one file to edit.

export const DEMO_TENANT = {
  name: 'Khaleej Cargo Services',
  legalName: 'Khaleej Cargo Services LLC (fictional)',
  slug: 'khaleej-cargo',
  refPrefix: 'KCS',
  domain: 'khaleejcargo.ae',
  whatsappNumber: '+97142342210',
  timezone: 'Asia/Dubai',
} as const;

export const DEMO_OPERATOR = { name: 'Nawfel Bacha', email: 'nawfel@marsa.local' } as const;

export interface DemoUser {
  key: 'faisal' | 'khalid' | 'reema' | 'sara' | 'imran' | 'joseph';
  name: string;
  email: string;
  role: Exclude<Role, 'operator'>;
  department: Department;
  title: string;
  salutation?: string;
  whatsappPhone?: string;
}

export const DEMO_USERS: DemoUser[] = [
  {
    key: 'faisal',
    name: 'Faisal Rahman',
    email: 'faisal@khaleejcargo.ae',
    role: 'manager',
    department: 'operations',
    title: 'Operations Manager',
    salutation: 'Mr. Faisal',
    whatsappPhone: '+971501230002',
  },
  {
    key: 'khalid',
    name: 'Khalid Al Mansoori',
    email: 'khalid@khaleejcargo.ae',
    role: 'owner',
    department: 'management',
    title: 'Owner',
    salutation: 'Mr. Khalid',
    whatsappPhone: '+971501230001',
  },
  {
    key: 'reema',
    name: 'Reema Haddad',
    email: 'reema@khaleejcargo.ae',
    role: 'manager',
    department: 'finance',
    title: 'Finance Manager',
    salutation: 'Ms. Reema',
  },
  {
    key: 'sara',
    name: 'Sara Thomas',
    email: 'sara@khaleejcargo.ae',
    role: 'staff',
    department: 'sales',
    title: 'Pricing Executive',
  },
  {
    key: 'imran',
    name: 'Imran Qureshi',
    email: 'imran@khaleejcargo.ae',
    role: 'staff',
    department: 'operations',
    title: 'Documentation Executive',
  },
  {
    key: 'joseph',
    name: "Joseph D'Souza",
    email: 'joseph@khaleejcargo.ae',
    role: 'staff',
    department: 'finance',
    title: 'Accounts Executive',
  },
];

export const DEMO_MAILBOXES = [
  { address: 'quotes@khaleejcargo.ae', purpose: 'quotes' },
  { address: 'accounts@khaleejcargo.ae', purpose: 'accounts' },
  { address: 'ops@khaleejcargo.ae', purpose: 'operations' },
] as const;

export interface DemoOrganization {
  key: string;
  name: string;
  kind: OrganizationKind;
  roles?: OrganizationKind[];
  country: string;
  city?: string;
  emails?: string[];
  trn?: string;
  paymentTermsDays?: number;
  preferredLanguage?: 'en' | 'ar';
  flags?: { requiresCertificateOfOrigin?: boolean; requiresLegalisedDocs?: boolean };
  tags?: string[];
  contacts?: Array<{
    name: string;
    salutation?: string;
    email?: string;
    whatsappPhone?: string;
    roleTitle?: string;
  }>;
}

/** The organizations named in the mockups (09 §1.6), plus the counterparties the fixed stories need. */
export const DEMO_ORGANIZATIONS: DemoOrganization[] = [
  // Customers
  {
    key: 'al_majid',
    name: 'Al Majid Trading',
    kind: 'customer',
    country: 'AE',
    city: 'Dubai',
    emails: ['hassan@almajidtrading.ae'],
    paymentTermsDays: 30,
    contacts: [
      {
        name: 'Hassan Al Majid',
        salutation: 'Mr. Hassan',
        email: 'hassan@almajidtrading.ae',
        roleTitle: 'Purchasing',
      },
    ],
  },
  {
    key: 'al_noor',
    name: 'Al Noor Trading LLC',
    kind: 'customer',
    roles: ['consignee'],
    country: 'AE',
    city: 'Dubai',
    emails: ['imports@alnoortrading.ae'],
    paymentTermsDays: 45,
    flags: { requiresCertificateOfOrigin: true },
    contacts: [{ name: 'Omar Siddiqui', email: 'imports@alnoortrading.ae', roleTitle: 'Import manager' }],
  },
  {
    key: 'gulf_steel',
    name: 'Gulf Steel Works LLC',
    kind: 'customer',
    roles: ['shipper'],
    country: 'AE',
    city: 'Jebel Ali Free Zone',
    emails: ['logistics@gulfsteelworks.ae'],
    paymentTermsDays: 60,
    contacts: [{ name: 'Rajesh Menon', email: 'logistics@gulfsteelworks.ae' }],
  },
  {
    key: 'bluewave',
    name: 'Bluewave Textiles',
    kind: 'customer',
    roles: ['shipper'],
    country: 'AE',
    city: 'Sharjah',
    emails: ['shipping@bluewavetextiles.ae'],
    paymentTermsDays: 30,
    contacts: [{ name: 'Priya Nair', email: 'shipping@bluewavetextiles.ae' }],
  },
  {
    key: 'horizon',
    name: 'Horizon Foods',
    kind: 'customer',
    roles: ['consignee'],
    country: 'AE',
    city: 'Dubai',
    emails: ['supply@horizonfoods.ae'],
    paymentTermsDays: 30,
    contacts: [{ name: 'Daniel Costa', email: 'supply@horizonfoods.ae', whatsappPhone: '+971502220301' }],
  },
  {
    key: 'zenith',
    name: 'Zenith Electronics',
    kind: 'customer',
    roles: ['consignee', 'shipper'],
    country: 'AE',
    city: 'Dubai',
    emails: ['ops@zenithelectronics.ae'],
    paymentTermsDays: 45,
    contacts: [{ name: 'Li Wei', email: 'ops@zenithelectronics.ae' }],
  },
  {
    key: 'desert_rose',
    name: 'Desert Rose Cosmetics',
    kind: 'customer',
    roles: ['shipper'],
    country: 'AE',
    city: 'Dubai',
    emails: ['export@desertrosecosmetics.ae'],
    paymentTermsDays: 30,
  },
  {
    key: 'al_fajr',
    name: 'Al Fajr Building Materials',
    kind: 'customer',
    country: 'AE',
    city: 'Abu Dhabi',
    emails: ['procurement@alfajrbm.ae'],
    paymentTermsDays: 60,
    preferredLanguage: 'ar',
  },
  {
    key: 'oasis',
    name: 'Oasis Medical Supplies',
    kind: 'customer',
    country: 'AE',
    city: 'Dubai',
    emails: ['orders@oasismedical.ae'],
    paymentTermsDays: 45,
    flags: { requiresLegalisedDocs: true },
  },
  {
    key: 'pearl',
    name: 'Pearl Home Furnishings',
    kind: 'customer',
    country: 'AE',
    city: 'Dubai',
    emails: ['logistics@pearlhome.ae'],
    paymentTermsDays: 30,
  },
  // Overseas shippers and consignees
  {
    key: 'mundra_pipe',
    name: 'Mundra Pipe Traders Pvt Ltd',
    kind: 'consignee',
    country: 'IN',
    city: 'Mundra',
    emails: ['imports@mundrapipe.in'],
  },
  {
    key: 'ningbo_hengda',
    name: 'Ningbo Hengda Export Co.',
    kind: 'shipper',
    country: 'CN',
    city: 'Ningbo',
    emails: ['export@hengda-ningbo.cn'],
    contacts: [
      {
        name: 'Ms. Chen',
        salutation: 'Ms. Chen',
        email: 'chen@hengda-ningbo.cn',
        roleTitle: 'Export documentation',
      },
    ],
  },
  // Carriers
  { key: 'msc', name: 'MSC', kind: 'carrier', country: 'CH', emails: ['documentation.jea@msc.example'] },
  { key: 'lufthansa', name: 'Lufthansa Cargo', kind: 'carrier', country: 'DE' },
  { key: 'qatar', name: 'Qatar Airways Cargo', kind: 'carrier', country: 'QA' },
  { key: 'emirates', name: 'Emirates SkyCargo', kind: 'carrier', country: 'AE' },
  // Partner agents
  {
    key: 'sino_bridge',
    name: 'Sino Bridge Logistics',
    kind: 'partner_agent',
    roles: ['supplier'],
    country: 'CN',
    city: 'Shanghai',
    emails: ['ops@sinobridge.cn'],
    tags: ['CN', 'asia'],
  },
  // Suppliers
  {
    key: 'gulf_line',
    name: 'Gulf Line Haulage',
    kind: 'supplier',
    country: 'AE',
    city: 'Dubai',
    trn: '100234567800003',
    emails: ['billing@gulflinehaulage.ae'],
  },
  {
    key: 'desert_logistics',
    name: 'Desert Logistics',
    kind: 'supplier',
    country: 'AE',
    city: 'Dubai',
    emails: ['accounts@desertlogistics.ae'],
  },
  {
    key: 'emirates_port',
    name: 'Emirates Port Services',
    kind: 'supplier',
    country: 'AE',
    city: 'Jebel Ali',
    trn: '100456789100003',
    emails: ['invoices@emiratesportservices.ae'],
  },
  {
    key: 'msc_gulf',
    name: 'MSC Gulf',
    kind: 'supplier',
    roles: ['carrier'],
    country: 'AE',
    city: 'Jebel Ali',
    trn: '100567891200003',
    emails: ['ar@mscgulf.example'],
  },
];

/** A handful of shipments for seed v1; the full fixed points and background volume arrive in M2/M10. */
export interface DemoShipment {
  ref: string;
  mode: 'sea_fcl' | 'sea_lcl' | 'air' | 'road';
  direction: 'import' | 'export';
  stage: 'quoted' | 'booked' | 'documents_pending' | 'in_transit' | 'arrived' | 'customs' | 'delivered';
  statusFlag: 'ok' | 'attention' | 'blocked';
  customer: string;
  shipper?: string;
  consignee?: string;
  carrier?: string;
  partner?: string;
  origin: [code: string, name: string];
  destination: [code: string, name: string];
  /** Offsets in days from the anchor date (00:00 local + hours). */
  bookedDays?: number;
  etdDays?: number;
  etaDays?: number;
  atdDays?: number;
  mblNo?: string;
  containers?: Array<{ number: string; type: string; seal?: string }>;
  pieces?: number;
  packageType?: string;
  grossWeightKg?: number;
  commodity?: string;
  incoterm?: string;
  isInsured?: boolean;
  weBookedMainFreight?: boolean;
  currentLocation?: string;
}

export const DEMO_SHIPMENTS_V1: DemoShipment[] = [
  {
    ref: 'KCS-10318',
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'in_transit',
    statusFlag: 'blocked',
    customer: 'al_noor',
    shipper: 'ningbo_hengda',
    consignee: 'al_noor',
    carrier: 'msc',
    partner: 'sino_bridge',
    origin: ['CNNGB', 'Ningbo'],
    destination: ['AEJEA', 'Jebel Ali'],
    bookedDays: -25,
    atdDays: -15,
    etaDays: 2,
    mblNo: 'MEDU7724519',
    containers: [{ number: 'MSCU6612083', type: '40HC' }],
    pieces: 1240,
    packageType: 'CTN',
    grossWeightKg: 18900,
    commodity: 'Household goods',
    incoterm: 'CIF',
    isInsured: true,
    weBookedMainFreight: false,
  },
  {
    ref: 'KCS-10342',
    mode: 'sea_fcl',
    direction: 'export',
    stage: 'documents_pending',
    statusFlag: 'attention',
    customer: 'gulf_steel',
    shipper: 'gulf_steel',
    consignee: 'mundra_pipe',
    carrier: 'msc',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['INMUN', 'Mundra'],
    bookedDays: -10,
    etdDays: 3,
    containers: [{ number: 'MSKU4821930', type: '40GP', seal: '0094412' }],
    pieces: 42,
    packageType: 'BDL',
    grossWeightKg: 18040,
    commodity: 'Welded steel pipes',
    incoterm: 'CFR',
  },
  {
    ref: 'KCS-10377',
    mode: 'air',
    direction: 'export',
    stage: 'quoted',
    statusFlag: 'ok',
    customer: 'al_majid',
    shipper: 'al_majid',
    origin: ['AEDXB', 'Dubai'],
    destination: ['DEFRA', 'Frankfurt'],
    etdDays: 2,
    pieces: 3,
    packageType: 'PLT',
    grossWeightKg: 420,
    commodity: 'Machine spare parts',
  },
  {
    ref: 'KCS-10291',
    mode: 'road',
    direction: 'export',
    stage: 'customs',
    statusFlag: 'attention',
    customer: 'bluewave',
    shipper: 'bluewave',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['SARUH', 'Riyadh'],
    bookedDays: -6,
    atdDays: -2,
    etaDays: 1,
    pieces: 18,
    packageType: 'PLT',
    grossWeightKg: 9600,
    commodity: 'Cotton fabric rolls',
    currentLocation: 'Batha border',
  },
];
