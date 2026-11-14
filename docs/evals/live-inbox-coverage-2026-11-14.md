# Live demo inbox coverage (2026-11-14, AI live)

40 requests sent as guests to demo@usemarsa.com through the real worker (`pnpm --filter @marsa/worker inbox-coverage`).
Priced draft or supplier requests: **34 of 40 (85%)**. Ended silently: **0**.

The six that asked the customer are by design: dangerous goods and temperature-controlled cargo ask once
for the ready date and incoterm before suppliers are asked (B257); the Shanghai request gave a chargeable
weight but no gross weight or sizes, and the flowers no volume. Earlier runs and what they fixed: B282.

| Key | Kind | Subject | Ended in | Detail | Seconds |
| --- | --- | --- | --- | --- | --- |
| air-01 | air export | RFQ air freight Dubai to Frankfurt | Supplier requests drafted for review | RR-1002 · Dubai → Frankfurt airport | 14 |
| air-02 | air export | Quote DXB-LHR 350 kg | Priced draft ready for review | Q-1197 · DXB → London Heathrow · AED 4,529 | 23 |
| air-03 | air import | Import air shipment from Mumbai | Priced draft ready for review | Q-1195 · Mumbai (BOM) → Dubai · AED 2,908 | 20 |
| air-04 | air import | Air freight Shanghai to Dubai - electronics | Customer asked for the missing details | Q-1198 · PVG → DXB | 14 |
| air-05 | air DG | DG air shipment - lithium batteries UN3480 to Amsterdam | Customer asked for the missing details | Q-1199 · Dubai → Amsterdam | 18 |
| air-06 | air perishable import | Fresh flowers Nairobi to Dubai weekly | Customer asked for the missing details | Q-1200 · Nairobi (NBO) → Dubai | 23 |
| air-07 | air export | Rate request DXB to New York JFK | Priced draft ready for review | Q-1201 · Dubai → New York JFK · AED 12,241 | 37 |
| air-08 | air export | Airfreight to Sydney | Priced draft ready for review | Q-1202 · DXB → SYD · AED 11,890 | 37 |
| air-09 | air cross-trade | Cross trade air Guangzhou to Jeddah | Supplier requests drafted for review | RR-1003 · Guangzhou (CAN) → Jeddah (JED) | 31 |
| air-10 | air multi-route | Two quotes needed - Frankfurt and Munich | Priced draft ready for review | Q-1205 · Dubai → Frankfurt · AED 3,680 | 70 |
| fcl-01 | sea FCL export | RFQ 2x40HC Jebel Ali to Nhava Sheva | Supplier requests drafted for review | RR-1005 · Jebel Ali → Nhava Sheva | 64 |
| fcl-02 | sea FCL import | Import 1x40HC Shanghai to Jebel Ali | Supplier requests drafted for review | RR-1004 · Shanghai → Dubai Investment Park | 39 |
| fcl-03 | sea FCL import | Ningbo to Jebel Ali 1x20GP | Priced draft ready for review | Q-1208 · Ningbo → Jebel Ali · AED 10,126 | 70 |
| fcl-04 | sea FCL export | Jebel Ali to Hamburg 1x40 | Priced draft ready for review | Q-1207 · Jebel Ali → Hamburg · AED 15,895 | 47 |
| fcl-05 | sea FCL export | FCL to Santos Brazil | Supplier requests drafted for review | RR-1006 · Jebel Ali → Santos, Brazil | 72 |
| fcl-06 | sea FCL export | Mombasa 1x40HC used clothes | Priced draft ready for review | Q-1212 · jebel ali → mombasa · AED 11,310 | 89 |
| fcl-07 | sea FCL reefer | Reefer 1x40RF frozen chicken Jebel Ali to Dammam | Customer asked for the missing details | Q-1210 · Jebel Ali → Dammam | 74 |
| fcl-08 | sea FCL DG | DG FCL paint UN1263 to Rotterdam | Customer asked for the missing details | Q-1211 · Jebel Ali → Rotterdam | 72 |
| fcl-09 | sea FCL other UAE origin | Khalifa Port to Mundra 3x40HC | Priced draft ready for review | Q-1215 · Khalifa Port → Mundra, India · AED 10,425 | 85 |
| fcl-10 | sea FCL cross-trade | Cross trade Chennai to Mombasa 2x20 | Supplier requests drafted for review | RR-1007 · Chennai → Mombasa | 89 |
| lcl-01 | sea LCL export | LCL Jebel Ali to Karachi 3 cbm | Priced draft ready for review | Q-1214 · Jebel Ali → Karachi · AED 1,559 | 103 |
| lcl-02 | sea LCL import | LCL Shanghai to Jebel Ali 5 cbm | Priced draft ready for review | Q-1217 · Shanghai → Al Quoz · AED 2,112 | 99 |
| lcl-03 | sea LCL import | Nhava Sheva to Jebel Ali LCL | Priced draft ready for review | Q-1216 · Nhava Sheva → Jebel Ali · AED 1,511 | 95 |
| lcl-04 | sea LCL export | LCL to Hamburg 2 pallets | Priced draft ready for review | Q-1218 · Jebel Ali → Hamburg · AED 1,670 | 105 |
| lcl-05 | sea LCL other UAE origin | Abu Dhabi to Dammam LCL 4 cbm | Priced draft ready for review | Q-1220 · Abu Dhabi (Khalifa Port) → Dammam · AED 804 | 116 |
| lcl-06 | sea LCL export | Small shipment to Mombasa | Priced draft ready for review | Q-1219 · Dubai → Mombasa · AED 1,433 | 109 |
| road-01 | road export | FTL Jebel Ali to Riyadh | Priced draft ready for review | Q-1221 · Jebel Ali → Riyadh · AED 6,669 | 191 |
| road-02 | road export | Truck Dubai to Muscat | Priced draft ready for review | Q-1223 · Dubai → Muscat · AED 3,819 | 130 |
| road-03 | road other UAE origin | Sharjah to Doha trucking | Priced draft ready for review | Q-1222 · Sharjah → Doha · AED 5,358 | 134 |
| road-04 | road other UAE origin | Abu Dhabi to Kuwait FTL | Priced draft ready for review | Q-1224 · Abu Dhabi (Mussafah) → Kuwait City · AED 7,182 | 146 |
| road-05 | road reefer | Reefer truck Jebel Ali to Dammam | Customer asked for the missing details | Q-1227 · Jebel Ali → Dammam | 150 |
| road-06 | road import | Riyadh to Dubai return load | Priced draft ready for review | Q-1226 · Riyadh → Dubai (Al Quoz) · AED 5,301 | 154 |
| msg-01 | whatsapp style | rate | Priced draft ready for review | Q-1225 · jea → mombasa · AED 7,389 | 142 |
| msg-02 | whatsapp style | price pls | Priced draft ready for review | Q-1228 · dxb → lhr · AED 7,273 | 160 |
| msg-03 | messy | RE: RE: shipment | Priced draft ready for review | Q-1229 · Jebel Ali free zone → Dammam, Saudi · AED 3,016 | 227 |
| msg-04 | forwarded customer request | Fwd: Enquiry - 40ft to Durban | Priced draft ready for review | Q-1230 · Jebel Ali → Durban · AED 13,764 | 179 |
| ar-01 | arabic air | طلب عرض سعر شحن جوي | Priced draft ready for review | Q-1232 · دبي → القاهرة · AED 2,722 | 195 |
| ar-02 | arabic sea | سعر حاوية ٤٠ قدم إلى جدة | Supplier requests drafted for review | RR-1009 · جبل علي → ميناء جدة | 213 |
| att-01 | attachment only (PDF) | RFQ | Supplier requests drafted for review | RR-1008 · Dubai (DXB) → Riyadh (RUH), door delivery Al Malaz | 187 |
| att-02 | attachment only (Excel, two lanes) | Please quote attached | Priced draft ready for review | Q-1234 · Jebel Ali → Dammam · AED 16,448 | 213 |
