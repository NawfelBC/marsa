import type { GoldenLink } from './types';

// Golden cases for `message.link_shipment` (10-testing §4.1: 40 cases): the AI fallback when references
// and threads did not decide (02 §3.1 step 7). Code passes up to 10 open shipments; the model must pick
// one only when the message clearly points to it (customer, route, mode, dates, a mistyped reference),
// and answer null when two fit equally or none does.

export interface LinkShipment {
  shipmentId: string;
  ref: string;
  customer: string;
  route: string;
  mode: 'sea_fcl' | 'sea_lcl' | 'air' | 'road';
  eta: string;
  keyRefs: string[];
}

const id = (n: number) => `5b1c0d2e-7f3a-4b6c-9d8e-${String(n).padStart(12, '0')}`;

export const LINK_SHIPMENTS: Record<string, LinkShipment> = {
  majidAir: {
    shipmentId: id(1),
    ref: 'KCS-10377',
    customer: 'Al Majid Trading',
    route: 'Dubai → Frankfurt',
    mode: 'air',
    eta: '2026-10-29',
    keyRefs: ['KCS10377', '17612345605'],
  },
  majidSea: {
    shipmentId: id(2),
    ref: 'KCS-10318',
    customer: 'Al Majid Trading',
    route: 'Ningbo → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-10-29',
    keyRefs: ['KCS10318', 'MSCU6612083'],
  },
  majidRoad: {
    shipmentId: id(3),
    ref: 'KCS-10390',
    customer: 'Al Majid Trading',
    route: 'Dubai → Riyadh',
    mode: 'road',
    eta: '2026-10-31',
    keyRefs: ['KCS10390'],
  },
  bluewaveMumbai: {
    shipmentId: id(4),
    ref: 'KCS-10342',
    customer: 'Bluewave Textiles',
    route: 'Nhava Sheva → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-11-02',
    keyRefs: ['KCS10342', 'MEDU7724519', 'MSKU4821930'],
  },
  bluewaveChennai: {
    shipmentId: id(5),
    ref: 'KCS-10356',
    customer: 'Bluewave Textiles',
    route: 'Chennai → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-11-09',
    keyRefs: ['KCS10356', 'TGHU8452112'],
  },
  bluewaveAir: {
    shipmentId: id(6),
    ref: 'KCS-10361',
    customer: 'Bluewave Textiles',
    route: 'Mumbai → Dubai',
    mode: 'air',
    eta: '2026-10-28',
    keyRefs: ['KCS10361', '15712345605'],
  },
  orientQingdao: {
    shipmentId: id(7),
    ref: 'KCS-10333',
    customer: 'Orient Furniture',
    route: 'Qingdao → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-11-12',
    keyRefs: ['KCS10333', 'CMAU7741020'],
  },
  orientShanghai: {
    shipmentId: id(8),
    ref: 'KCS-10329',
    customer: 'Orient Furniture',
    route: 'Shanghai → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-11-05',
    keyRefs: ['KCS10329', 'OOLU6172405'],
  },
  zenithLcl: {
    shipmentId: id(9),
    ref: 'KCS-10347',
    customer: 'Zenith Spices',
    route: 'Nhava Sheva → Jebel Ali',
    mode: 'sea_lcl',
    eta: '2026-10-30',
    keyRefs: ['KCS10347', 'HLXU3509816'],
  },
  noorSteel: {
    shipmentId: id(10),
    ref: 'KCS-10352',
    customer: 'Al Noor Trading',
    route: 'Jebel Ali → Riyadh',
    mode: 'road',
    eta: '2026-10-28',
    keyRefs: ['KCS10352'],
  },
  noorHamburg: {
    shipmentId: id(11),
    ref: 'KCS-10368',
    customer: 'Al Noor Trading',
    route: 'Hamburg → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-11-20',
    keyRefs: ['KCS10368', 'TCNU4820934'],
  },
  desertLondon: {
    shipmentId: id(12),
    ref: 'KCS-10372',
    customer: 'Desert Bloom Cosmetics',
    route: 'Dubai → London',
    mode: 'air',
    eta: '2026-10-27',
    keyRefs: ['KCS10372', '12512345605'],
  },
  desertParis: {
    shipmentId: id(13),
    ref: 'KCS-10374',
    customer: 'Desert Bloom Cosmetics',
    route: 'Dubai → Paris',
    mode: 'air',
    eta: '2026-10-30',
    keyRefs: ['KCS10374', '07412345605'],
  },
  cityMuscat: {
    shipmentId: id(14),
    ref: 'KCS-10381',
    customer: 'City Electronics',
    route: 'Dubai → Muscat',
    mode: 'road',
    eta: '2026-10-28',
    keyRefs: ['KCS10381'],
  },
  cityShenzhen: {
    shipmentId: id(15),
    ref: 'KCS-10363',
    customer: 'City Electronics',
    route: 'Shenzhen → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-11-15',
    keyRefs: ['KCS10363', 'SEGU9012444'],
  },
  gulfHomeware: {
    shipmentId: id(16),
    ref: 'KCS-10325',
    customer: 'Gulf Homeware',
    route: 'Shanghai → Jebel Ali',
    mode: 'sea_fcl',
    eta: '2026-11-05',
    keyRefs: ['KCS10325', 'FCIU3388055'],
  },
};

const majid = ['majidAir', 'majidSea', 'majidRoad'];
const bluewave = ['bluewaveMumbai', 'bluewaveChennai', 'bluewaveAir'];
const orient = ['orientQingdao', 'orientShanghai'];
const desert = ['desertLondon', 'desertParis'];
const city = ['cityMuscat', 'cityShenzhen'];
const noor = ['noorSteel', 'noorHamburg'];
const mix = (...groups: string[][]) => groups.flat();

const HASSAN: [string, string] = ['hassan@almajidtrading.ae', 'Hassan Al Majid'];
const SANA: [string, string] = ['sana@bluewave-logistics.in', 'Sana Iyer'];
const LIWEI: [string, string] = ['ops@orientfurniture.ae', 'Li Wei'];
const MARYAM: [string, string] = ['logistics@desertbloom.ae', 'Maryam Haddad'];
const AHMED: [string, string] = ['ahmed@cityelectronics.ae', 'Ahmed Saleh'];
const SAEED: [string, string] = ['ops@alnoortrading.ae', 'Saeed Al Noor'];

export const LINK_CASES: GoldenLink[] = [
  // The customer's only shipment of that mode or route.
  {
    slug: 'air-frankfurt',
    message: {
      subject: 'Frankfurt pallets',
      summary: 'Customer asks whether the pallets to Frankfurt have been picked up.',
      from: HASSAN,
    },
    candidates: mix(majid, bluewave),
    expect: 'majidAir',
  },
  {
    slug: 'sea-ningbo',
    message: {
      subject: 'Container from Ningbo',
      summary: 'Customer asks for the arrival date of the container from Ningbo.',
      from: HASSAN,
    },
    candidates: mix(majid, orient),
    expect: 'majidSea',
  },
  {
    slug: 'road-riyadh',
    message: {
      subject: 'Truck to Riyadh',
      summary: 'Customer asks if the truck to Riyadh has crossed the border.',
      from: HASSAN,
    },
    candidates: mix(majid, noor),
    expect: 'majidRoad',
  },
  {
    slug: 'mumbai-boxes',
    message: {
      subject: 'Any news?',
      summary: 'Customer asks for an update on the sea container from Nhava Sheva.',
      from: SANA,
    },
    candidates: mix(bluewave, majid),
    expect: 'bluewaveMumbai',
  },
  {
    slug: 'chennai-container',
    message: {
      subject: 'Chennai shipment',
      summary: 'Customer asks when the Chennai container will reach Jebel Ali.',
      from: SANA,
    },
    candidates: mix(bluewave),
    expect: 'bluewaveChennai',
  },
  {
    slug: 'mumbai-air',
    message: {
      subject: 'Air shipment samples',
      summary: 'Customer asks if the air shipment of fabric samples from Mumbai landed in Dubai.',
      from: SANA,
    },
    candidates: mix(bluewave, desert),
    expect: 'bluewaveAir',
  },
  {
    slug: 'qingdao-furniture',
    message: {
      subject: 'Qingdao order',
      summary: 'Customer asks for the ETA of the furniture container from Qingdao.',
      from: LIWEI,
    },
    candidates: mix(orient, city),
    expect: 'orientQingdao',
  },
  {
    slug: 'shanghai-furniture',
    message: {
      subject: 'Shanghai container status',
      summary: 'Customer asks whether the Shanghai container is still on schedule.',
      from: LIWEI,
    },
    candidates: mix(orient, ['gulfHomeware']),
    expect: 'orientShanghai',
  },
  {
    slug: 'london-cosmetics',
    message: {
      subject: 'London delivery',
      summary: 'Customer asks for proof of delivery for the cosmetics flown to London.',
      from: MARYAM,
    },
    candidates: mix(desert, majid),
    expect: 'desertLondon',
  },
  {
    slug: 'paris-cosmetics',
    message: {
      subject: 'Paris flight',
      summary: 'Customer asks which flight the Paris shipment is on.',
      from: MARYAM,
    },
    candidates: mix(desert),
    expect: 'desertParis',
  },
  {
    slug: 'muscat-truck',
    message: {
      subject: 'Muscat',
      summary: 'Customer asks when the truck to Muscat will arrive.',
      from: AHMED,
    },
    candidates: mix(city, noor),
    expect: 'cityMuscat',
  },
  {
    slug: 'shenzhen-sea',
    message: {
      subject: 'Shenzhen phones',
      summary: 'Customer asks for the vessel name of the Shenzhen container.',
      from: AHMED,
    },
    candidates: mix(city),
    expect: 'cityShenzhen',
  },
  {
    slug: 'hamburg-machinery',
    message: {
      subject: 'Hamburg machines',
      summary: 'Customer asks if the machinery container from Hamburg has sailed.',
      from: SAEED,
    },
    candidates: mix(noor, majid),
    expect: 'noorHamburg',
  },
  {
    slug: 'riyadh-steel',
    message: {
      subject: 'Steel delivery Riyadh',
      summary: 'Customer asks for the delivery time of the steel truck to Riyadh.',
      from: SAEED,
    },
    candidates: mix(noor, city),
    expect: 'noorSteel',
  },

  // A mistyped reference (wrong check digit or a missing digit) close to one candidate's.
  {
    slug: 'container-typo',
    message: {
      subject: 'MSCU 6612084',
      summary: 'Partner says container MSCU 6612084 arrives Thursday.',
      from: ['ops@hengda-export.cn', 'Ms. Chen'],
      references: [{ kind: 'container', value: 'MSCU6612084' }],
    },
    candidates: mix(majid, bluewave),
    expect: 'majidSea',
  },
  {
    slug: 'container-typo-2',
    message: {
      subject: 'Container MSKU 482193',
      summary: 'Agent reports container MSKU482193 discharged in Colombo.',
      from: ['ops@ceylonfreight.lk', 'Ruwan Perera'],
      references: [{ kind: 'container', value: 'MSKU482193' }],
    },
    candidates: mix(bluewave, orient),
    expect: 'bluewaveMumbai',
  },
  {
    slug: 'bl-typo',
    message: {
      subject: 'B/L MEDU772451',
      summary: 'Agent sends a correction request for B/L MEDU772451.',
      from: ['docs@sinobridge-log.cn', 'Sino Bridge Documentation'],
      references: [{ kind: 'mbl', value: 'MEDU772451' }],
    },
    candidates: mix(bluewave, orient, majid),
    expect: 'bluewaveMumbai',
  },
  {
    slug: 'awb-typo',
    message: {
      subject: 'AWB 176-1234560',
      summary: 'Airline reports AWB 176-1234560 offloaded from the Frankfurt flight.',
      from: ['cargo@emirates.test', 'Emirates SkyCargo'],
      references: [{ kind: 'awb', value: '1761234560' }],
    },
    candidates: mix(majid, desert),
    expect: 'majidAir',
  },
  {
    slug: 'job-ref-typo',
    message: {
      subject: 'Re: KCS-1033',
      summary: 'Customer asks about job KCS-1033 furniture from Qingdao.',
      from: LIWEI,
      references: [{ kind: 'job_ref', value: 'KCS1033' }],
    },
    candidates: mix(orient),
    expect: 'orientQingdao',
  },

  // Dates point to one shipment.
  {
    slug: 'eta-thursday',
    message: {
      subject: 'Arrival Thursday 29 Oct',
      summary: 'Customer asks for the delivery slot of the shipment arriving on 29 October by sea.',
      from: HASSAN,
    },
    candidates: mix(majid),
    expect: 'majidSea',
  },
  {
    slug: 'eta-27-october',
    message: {
      subject: 'Landing 27 October',
      summary: 'Customer asks if the air shipment landing on 27 October was collected by the consignee.',
      from: MARYAM,
    },
    candidates: mix(desert),
    expect: 'desertLondon',
    tags: ['date'],
  },

  // Partner and supplier messages: the route or the goods decide.
  {
    slug: 'supplier-hengda',
    message: {
      subject: 'Commercial invoice',
      summary: 'Ningbo supplier sends the signed commercial invoice for the Al Majid container.',
      from: ['export@hengda-export.cn', 'Ms. Chen'],
    },
    candidates: mix(majid, orient),
    expect: 'majidSea',
  },
  {
    slug: 'agent-chennai',
    message: {
      subject: 'Feeder update',
      summary: 'Agent in Chennai confirms loading of the Bluewave container on the feeder.',
      from: ['ops@chennai-agent.in', 'Chennai Agent'],
    },
    candidates: mix(bluewave, orient),
    expect: 'bluewaveChennai',
  },
  {
    slug: 'trucker-muscat',
    message: {
      subject: 'Hatta border',
      summary: 'Trucking company says the City Electronics truck crossed into Oman.',
      from: ['dispatch@omanroad.om', 'Oman Road Transport'],
    },
    candidates: mix(city, noor, majid),
    expect: 'cityMuscat',
  },
  {
    slug: 'airline-paris',
    message: {
      subject: 'CDG arrival',
      summary: 'Airline confirms arrival in Paris of the Desert Bloom cosmetics shipment.',
      from: ['cargo@airfrance.test', 'Air France Cargo'],
    },
    candidates: mix(desert, bluewave),
    expect: 'desertParis',
  },
  {
    slug: 'arabic-subject-riyadh',
    message: {
      subject: 'شاحنة الرياض',
      summary: 'Customer asks in Arabic when the truck to Riyadh will deliver.',
      from: HASSAN,
    },
    candidates: mix(majid),
    expect: 'majidRoad',
  },
  {
    slug: 'arabic-subject-muscat',
    message: {
      subject: 'الشحنة إلى مسقط',
      summary: 'Customer asks in Arabic for the status of the delivery to Muscat.',
      from: AHMED,
    },
    candidates: mix(city),
    expect: 'cityMuscat',
  },
  {
    slug: 'lcl-spices',
    message: {
      subject: 'LCL spices',
      summary: 'Customer asks whether their LCL spice cartons have been unstuffed at the CFS.',
      from: ['imports@zenithspices.ae', 'Arun Pillai'],
    },
    candidates: mix(['zenithLcl'], bluewave),
    expect: 'zenithLcl',
  },

  // Two candidates fit equally, or none fits: null (a person decides).
  {
    slug: 'ambiguous-two-sea',
    message: {
      subject: 'Container update',
      summary: 'Customer asks when their container arrives at Jebel Ali.',
      from: SANA,
    },
    candidates: mix(bluewave),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'ambiguous-two-air',
    message: {
      subject: 'Our air shipment',
      summary: 'Customer asks for the status of their air shipment.',
      from: MARYAM,
    },
    candidates: mix(desert),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'ambiguous-shanghai',
    message: {
      subject: 'Shanghai box',
      summary: 'Partner asks about the Shanghai container arriving 5 November.',
      from: ['ops@sinobridge-log.cn', 'Chen Hui'],
    },
    candidates: mix(['orientShanghai', 'gulfHomeware']),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'no-match-route',
    message: {
      subject: 'Karachi shipment',
      summary: 'Customer asks about their shipment from Karachi.',
      from: HASSAN,
    },
    candidates: mix(majid),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'no-match-mode',
    message: {
      subject: 'Our reefer',
      summary: 'Customer asks about the temperature log of their reefer container.',
      from: AHMED,
    },
    candidates: mix(city),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'no-match-new-booking',
    message: {
      subject: 'New order',
      summary: 'Customer announces a new order to be shipped from Vietnam next month.',
      from: LIWEI,
    },
    candidates: mix(orient),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'unknown-sender',
    message: {
      subject: 'Shipment status',
      summary: 'An unknown sender asks for the status of "our shipment" without details.',
      from: ['info@unknownco.test', 'Unknown Co'],
    },
    candidates: mix(majid, bluewave, orient),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'general-question',
    message: {
      subject: 'Holiday hours',
      summary: 'Customer asks about the office opening hours during the national day holiday.',
      from: HASSAN,
    },
    candidates: mix(majid),
    expect: null,
    tags: ['null'],
  },
  {
    slug: 'other-customer-ref',
    message: {
      subject: 'KCS-10342?',
      summary: 'Customer asks about shipment KCS-10342 which belongs to a different customer.',
      from: HASSAN,
      references: [{ kind: 'job_ref', value: 'KCS10342' }],
    },
    candidates: mix(majid),
    expect: null,
    tags: ['null'],
  },

  {
    slug: 'named-customer-shanghai',
    message: {
      subject: 'Release request',
      summary: 'Agent in Shanghai asks for the release of the Gulf Homeware container.',
      from: ['ops@sinobridge-log.cn', 'Chen Hui'],
    },
    candidates: mix(['orientShanghai', 'gulfHomeware']),
    expect: 'gulfHomeware',
  },
  {
    slug: 'chennai-consignee',
    message: {
      subject: 'Consignee details',
      summary: 'Customer confirms the consignee details for the Chennai sea shipment.',
      from: SANA,
    },
    candidates: mix(bluewave, city),
    expect: 'bluewaveChennai',
  },

  // Long candidate lists: the right one among 10.
  {
    slug: 'ten-candidates-hamburg',
    message: {
      subject: 'Hamburg',
      summary: 'Customer asks for the B/L copy of the machinery shipment from Hamburg.',
      from: SAEED,
    },
    candidates: mix(noor, majid, bluewave, orient),
    expect: 'noorHamburg',
  },
  {
    slug: 'ten-candidates-paris',
    message: {
      subject: 'Paris POD',
      summary: 'Customer asks for proof of delivery of the Paris air shipment.',
      from: MARYAM,
    },
    candidates: mix(desert, majid, bluewave, city),
    expect: 'desertParis',
  },
];
