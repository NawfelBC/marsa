// UN/LOCODE reference coordinates for the map and the landing globe (design/FEATURES-WOW.md §5): every
// code the product knows (locodes.ts, ports.ts, the demo seed), Gulf road border crossings, and the main
// world ports and airports. Coordinates come from the UN/LOCODE code list (UNECE, public), rounded to
// 0.01°. Rows marked 'manual' have no coordinates in UN/LOCODE (common for the largest ports and
// airports); those were set by hand to the port terminal, airport or city centre.
//
// Unknown codes return null: callers leave such a shipment off the map rather than guess a position.
import type { LonLat } from './projection';

export type PortKind = 'sea' | 'air' | 'road' | 'inland';

export interface PortLocation {
  readonly code: string;
  readonly name: string;
  /** ISO 3166 alpha-2, the code's first two letters. */
  readonly country: string;
  readonly lat: number;
  readonly lon: number;
  readonly kind: PortKind;
}

type Row = [code: string, name: string, kind: PortKind, lat: number, lon: number, source?: 'manual'];

const ROWS: Row[] = [
  ['AEAUH', 'Abu Dhabi', 'air', 24.47, 54.37],
  ['AEDWC', 'Dubai World Central', 'air', 24.88, 55.17],
  ['AEDXB', 'Dubai', 'air', 25.25, 55.27],
  ['AEFJR', 'Fujairah', 'sea', 25.12, 56.33],
  ['AEHAT', 'Hatta', 'road', 24.78, 56.12],
  ['AEJEA', 'Jebel Ali', 'sea', 25.01, 55.06, 'manual'],
  ['AEKHL', 'Khalifa Port', 'sea', 24.83, 54.67],
  ['AEKLF', 'Khor Fakkan', 'sea', 25.33, 56.35],
  ['AERKT', 'Ras al Khaimah', 'sea', 25.78, 55.95],
  ['AESHJ', 'Sharjah', 'sea', 25.35, 55.38],
  ['AESIL', 'Al Sila', 'road', 24.07, 51.75],
  ['AFKBL', 'Kabul', 'air', 34.53, 69.17, 'manual'],
  ['ARBUE', 'Buenos Aires', 'sea', -34.58, -58.67],
  ['ATVIE', 'Vienna', 'air', 48.2, 16.37],
  ['AUMEL', 'Melbourne', 'sea', -37.82, 144.97],
  ['AUSYD', 'Sydney', 'sea', -33.85, 151.2],
  ['AZBAK', 'Baku', 'sea', 40.38, 49.85, 'manual'],
  ['AZGYD', 'Baku Heydar Aliyev', 'air', 40.47, 50.03],
  ['BDCGP', 'Chittagong', 'sea', 22.33, 91.83],
  ['BDDAC', 'Dhaka', 'air', 24.17, 90.42],
  ['BEANR', 'Antwerp', 'sea', 51.22, 4.42],
  ['BEBRU', 'Brussels', 'air', 50.83, 4.33],
  ['BHBAH', 'Bahrain', 'air', 26.27, 50.63],
  ['BHKBS', 'Khalifa Bin Salman Port', 'sea', 26.2, 50.62],
  ['BHKFC', 'King Fahd Causeway', 'road', 26.18, 50.32],
  ['BRGRU', 'Sao Paulo', 'air', -23.43, -46.47],
  ['BRSSZ', 'Santos', 'sea', -23.93, -46.32],
  ['CAVAN', 'Vancouver', 'sea', 49.29, -123.11, 'manual'],
  ['CAYTO', 'Toronto', 'air', 43.65, -79.38, 'manual'],
  ['CAYYZ', 'Toronto Pearson', 'air', 43.7, -79.63],
  ['CHZRH', 'Zurich', 'air', 47.46, 8.55, 'manual'],
  ['CNCAN', 'Guangzhou', 'sea', 23.39, 113.3, 'manual'],
  ['CNCTU', 'Chengdu', 'air', 30.58, 103.95, 'manual'],
  ['CNDLC', 'Dalian', 'sea', 38.92, 121.64, 'manual'],
  ['CNFOC', 'Fuzhou', 'sea', 25.93, 119.66, 'manual'],
  ['CNNGB', 'Ningbo', 'sea', 29.87, 121.55, 'manual'],
  ['CNPEK', 'Beijing', 'air', 40.08, 116.58, 'manual'],
  ['CNPVG', 'Shanghai Pudong', 'air', 31.14, 121.81, 'manual'],
  ['CNSHA', 'Shanghai', 'sea', 31.23, 121.47, 'manual'],
  ['CNSHK', 'Shekou', 'sea', 22.48, 113.92],
  ['CNSZX', 'Shenzhen', 'sea', 22.54, 114.06, 'manual'],
  ['CNTAO', 'Qingdao', 'sea', 36.07, 120.38, 'manual'],
  ['CNTXG', 'Tianjin Xingang', 'sea', 38.98, 117.7],
  ['CNXMN', 'Xiamen', 'sea', 24.48, 118.08, 'manual'],
  ['CNYTN', 'Yantian', 'sea', 22.6, 114.3],
  ['CNZGZ', 'Zhangjiagang', 'sea', 34.77, 113.67],
  ['CZPRG', 'Prague', 'air', 50.08, 14.43, 'manual'],
  ['DEBRV', 'Bremerhaven', 'sea', 53.53, 8.6],
  ['DEFRA', 'Frankfurt', 'air', 50.12, 8.68],
  ['DEHAM', 'Hamburg', 'sea', 53.52, 9.93],
  ['DEMUC', 'Munich', 'air', 48.15, 11.58],
  ['DJJIB', 'Djibouti', 'sea', 11.6, 43.13, 'manual'],
  ['DKCPH', 'Copenhagen', 'air', 55.67, 12.58],
  ['EGALY', 'Alexandria', 'sea', 31.18, 29.92],
  ['EGCAI', 'Cairo', 'air', 30.05, 31.25],
  ['EGPSD', 'Port Said', 'sea', 31.26, 32.3, 'manual'],
  ['EGSOK', 'Sokhna', 'sea', 29.65, 32.35],
  ['ESALG', 'Algeciras', 'sea', 36.13, -5.44, 'manual'],
  ['ESBCN', 'Barcelona', 'sea', 41.35, 2.16, 'manual'],
  ['ESMAD', 'Madrid', 'air', 40.42, -3.7, 'manual'],
  ['ESVLC', 'Valencia', 'sea', 39.45, -0.32, 'manual'],
  ['ETADD', 'Addis Ababa', 'air', 9.03, 38.74, 'manual'],
  ['FRCDG', 'Paris Charles de Gaulle', 'air', 49.02, 2.55],
  ['FRFOS', 'Fos-sur-Mer', 'sea', 43.43, 4.93],
  ['FRLEH', 'Le Havre', 'sea', 49.5, 0.1],
  ['FRMRS', 'Marseille', 'sea', 43.3, 5.4],
  ['GBFXT', 'Felixstowe', 'sea', 51.96, 1.33, 'manual'],
  ['GBLGP', 'London Gateway', 'sea', 51.5, 0.48],
  ['GBLHR', 'London Heathrow', 'air', 51.47, -0.45],
  ['GBSOU', 'Southampton', 'sea', 50.9, -1.4, 'manual'],
  ['GEPTI', 'Poti', 'sea', 42.15, 41.67, 'manual'],
  ['GETBS', 'Tbilisi', 'air', 41.72, 44.78],
  ['GHTEM', 'Tema', 'sea', 5.63, 0.01, 'manual'],
  ['GRATH', 'Athens', 'air', 37.98, 23.73],
  ['GRPIR', 'Piraeus', 'sea', 37.93, 23.62],
  ['HKHKG', 'Hong Kong', 'sea', 22.32, 114.17],
  ['IDCGK', 'Jakarta Soekarno-Hatta', 'air', -6.13, 106.66, 'manual'],
  ['IDJKT', 'Jakarta', 'sea', -6.13, 106.83],
  ['IDSUB', 'Surabaya', 'sea', -7.23, 112.75],
  ['INAMD', 'Ahmedabad', 'air', 23.03, 72.62],
  ['INBLR', 'Bangalore', 'air', 12.98, 77.58],
  ['INBOM', 'Mumbai', 'sea', 18.97, 72.82],
  ['INCCU', 'Kolkata', 'sea', 22.57, 88.35],
  ['INCOK', 'Cochin', 'sea', 9.97, 76.27],
  ['INDEL', 'Delhi', 'air', 28.61, 77.21, 'manual'],
  ['INHYD', 'Hyderabad', 'air', 17.39, 78.49, 'manual'],
  ['INHZA', 'Hazira', 'sea', 21.08, 72.62],
  ['INMAA', 'Chennai', 'sea', 13.08, 80.28],
  ['INMUN', 'Mundra', 'sea', 22.74, 69.7, 'manual'],
  ['INNSA', 'Nhava Sheva', 'sea', 18.95, 72.95, 'manual'],
  ['INPAV', 'Pipavav', 'sea', 20.97, 71.55],
  ['INTUT', 'Tuticorin', 'sea', 8.78, 78.13],
  ['INVTZ', 'Visakhapatnam', 'sea', 17.7, 83.3],
  ['IQUQR', 'Umm Qasr', 'sea', 30.03, 47.93],
  ['IRBND', 'Bandar Abbas', 'sea', 27.18, 56.27],
  ['ITGOA', 'Genoa', 'sea', 44.42, 8.95],
  ['ITMXP', 'Milan Malpensa', 'air', 45.63, 8.72],
  ['ITSPE', 'La Spezia', 'sea', 44.12, 9.83],
  ['JOAMM', 'Amman', 'air', 31.95, 35.93, 'manual'],
  ['JOAQJ', 'Aqaba', 'sea', 29.53, 35],
  ['JPKIX', 'Osaka Kansai', 'air', 34.43, 135.23, 'manual'],
  ['JPNRT', 'Tokyo Narita', 'air', 35.77, 140.39, 'manual'],
  ['JPOSA', 'Osaka', 'sea', 34.67, 135.5],
  ['JPTYO', 'Tokyo', 'sea', 35.68, 139.75],
  ['JPYOK', 'Yokohama', 'sea', 35.45, 139.65],
  ['KEMBA', 'Mombasa', 'sea', -4.04, 39.67, 'manual'],
  ['KENBO', 'Nairobi', 'air', -1.29, 36.82, 'manual'],
  ['KRICN', 'Incheon', 'air', 37.45, 126.72],
  ['KRPUS', 'Busan', 'sea', 35.13, 129.05],
  ['KWKWI', 'Kuwait City', 'air', 29.37, 47.98, 'manual'],
  ['KWSAA', 'Shuaiba', 'sea', 29.03, 48.13],
  ['KWSWK', 'Shuwaikh', 'sea', 29.35, 47.93],
  ['KZALA', 'Almaty', 'air', 43.25, 76.95],
  ['KZNQZ', 'Astana', 'air', 51.17, 71.43, 'manual'],
  ['LBBEY', 'Beirut', 'sea', 33.83, 35.48],
  ['LKCMB', 'Colombo', 'sea', 6.92, 79.85],
  ['MACMN', 'Casablanca Mohammed V', 'air', 33.37, -7.58],
  ['MAPTM', 'Tanger Med', 'sea', 35.89, -5.5, 'manual'],
  ['MXZLO', 'Manzanillo', 'sea', 19.05, -104.3],
  ['MYKUL', 'Kuala Lumpur', 'air', 3.14, 101.69, 'manual'],
  ['MYPKG', 'Port Klang', 'sea', 3, 101.4],
  ['MYTPP', 'Tanjung Pelepas', 'sea', 1.37, 103.55],
  ['NGAPP', 'Apapa', 'sea', 6.45, 3.36, 'manual'],
  ['NGLOS', 'Lagos', 'air', 6.45, 3.39, 'manual'],
  ['NLAMS', 'Amsterdam', 'air', 52.4, 4.82],
  ['NLRTM', 'Rotterdam', 'sea', 51.92, 4.5],
  ['NPKTM', 'Kathmandu', 'air', 27.7, 85.32, 'manual'],
  ['OMDQM', 'Duqm', 'sea', 19.65, 57.7],
  ['OMMCT', 'Muscat', 'sea', 23.6, 58.58],
  ['OMSLL', 'Salalah', 'sea', 16.94, 54, 'manual'],
  ['OMSOH', 'Sohar', 'sea', 24.5, 56.62, 'manual'],
  ['PHMNL', 'Manila', 'sea', 14.6, 120.97, 'manual'],
  ['PKBQM', 'Port Qasim', 'sea', 24.77, 67.33],
  ['PKKHI', 'Karachi', 'sea', 24.84, 66.98, 'manual'],
  ['PKLHE', 'Lahore', 'air', 31.55, 74.34, 'manual'],
  ['PLGDN', 'Gdansk', 'sea', 54.35, 18.65, 'manual'],
  ['PLWAW', 'Warsaw', 'air', 52.25, 21],
  ['PTLIS', 'Lisbon', 'sea', 38.72, -9.13],
  ['PTSIN', 'Sines', 'sea', 40.32, -8.05],
  ['QADOH', 'Doha', 'air', 25.29, 51.53, 'manual'],
  ['QAHMD', 'Hamad Port', 'sea', 25, 51.62],
  ['QASLW', 'Salwa', 'road', 24.73, 50.75],
  ['RUMOW', 'Moscow', 'air', 55.75, 37.6],
  ['RUNVS', 'Novorossiysk', 'sea', 44.72, 37.77],
  ['SADMM', 'Dammam', 'sea', 26.5, 50.2],
  ['SAJED', 'Jeddah', 'sea', 21.47, 39.17],
  ['SAJUB', 'Jubail', 'sea', 27.02, 49.67],
  ['SAKAC', 'King Abdullah Port', 'sea', 22.4, 39.08],
  ['SARUH', 'Riyadh', 'inland', 24.63, 46.77],
  ['SAYNB', 'Yanbu', 'sea', 24.07, 38.05],
  ['SDPZU', 'Port Sudan', 'sea', 19.61, 37.22, 'manual'],
  ['SEARN', 'Stockholm Arlanda', 'air', 59.65, 17.92, 'manual'],
  ['SGSIN', 'Singapore', 'sea', 1.28, 103.85],
  ['SOBBO', 'Berbera', 'sea', 10.44, 45.01, 'manual'],
  ['SOMGQ', 'Mogadishu', 'sea', 2.04, 45.34, 'manual'],
  ['THBKK', 'Bangkok', 'sea', 13.75, 100.52],
  ['THLCH', 'Laem Chabang', 'sea', 13.08, 100.88],
  ['TRAMR', 'Ambarli', 'sea', 40.97, 28.7],
  ['TRIST', 'Istanbul', 'air', 41.02, 28.97],
  ['TRMER', 'Mersin', 'sea', 36.72, 34.63],
  ['TWKHH', 'Kaohsiung', 'sea', 22.61, 120.28, 'manual'],
  ['TWTPE', 'Taipei', 'air', 25.03, 121.52],
  ['TZDAR', 'Dar es Salaam', 'sea', -6.8, 39.28],
  ['USCHI', 'Chicago', 'air', 41.88, -87.63, 'manual'],
  ['USHOU', 'Houston', 'sea', 29.75, -95.35],
  ['USJFK', 'New York JFK', 'air', 40.63, -73.77],
  ['USLAX', 'Los Angeles', 'sea', 34.05, -118.25],
  ['USLGB', 'Long Beach', 'sea', 33.77, -118.18],
  ['USMIA', 'Miami', 'air', 25.77, -80.19, 'manual'],
  ['USNYC', 'New York', 'sea', 40.7, -74],
  ['USORD', "Chicago O'Hare", 'air', 41.97, -87.9],
  ['USSAV', 'Savannah', 'sea', 32.08, -81.09, 'manual'],
  ['UZTAS', 'Tashkent', 'air', 41.3, 69.24, 'manual'],
  ['VNHAN', 'Hanoi', 'air', 21.03, 105.85],
  ['VNHPH', 'Haiphong', 'sea', 20.85, 106.68],
  ['VNSGN', 'Ho Chi Minh City', 'sea', 10.77, 106.67],
  ['ZADUR', 'Durban', 'sea', -29.85, 31.02],
  ['ZAJNB', 'Johannesburg', 'air', -26.2, 28.08],
];

const PORTS: ReadonlyMap<string, PortLocation> = new Map(
  ROWS.map(([code, name, kind, lat, lon]) => [
    code,
    { code, name, country: code.slice(0, 2), lat, lon, kind },
  ]),
);

const normalize = (code: string) => code.replace(/\s+/g, '').toUpperCase();

/** The reference row for a UN/LOCODE ("AEJEA", "ae jea"), or null when the table does not have it. */
export function portLocation(code: string): PortLocation | null {
  return PORTS.get(normalize(code)) ?? null;
}

/** lon/lat for a UN/LOCODE, or null for an unknown code. */
export function portCoordinates(code: string): LonLat | null {
  const port = portLocation(code);
  return port ? { lon: port.lon, lat: port.lat } : null;
}

/** Every code in the table, sorted. */
export function knownPortCodes(): string[] {
  return [...PORTS.keys()];
}
