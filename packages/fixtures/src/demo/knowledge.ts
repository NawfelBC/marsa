// The demo's knowledge sources (09 §1.6: 8 SOPs + 12 customer rules). Written for the demo: fictional
// procedures of Kanzara Cargo Services, clearly not legal or regulatory advice. The Knowledge Officer
// answers from these; the golden set for `knowledge.answer` uses their chunks.

export interface KnowledgeSourceSeed {
  key: string;
  title: string;
  kind: 'sop' | 'customer_rule';
  /** A customer rule belongs to a customer (organization key). */
  organization?: string;
  text: string;
}

const NOTE =
  'Internal procedure of Kanzara Cargo Services. Not legal advice: check current rules with the authority.';

export const KNOWLEDGE_SOURCES: KnowledgeSourceSeed[] = [
  {
    key: 'sop-hazardous-ksa',
    title: 'Hazardous cargo to Saudi Arabia',
    kind: 'sop',
    text: `# Hazardous cargo to Saudi Arabia
${NOTE}

## Documents
Every dangerous goods (DG) shipment to Saudi Arabia needs the shipper's DG declaration, the safety data sheet (MSDS) not older than 3 years, and the UN number and class on the commercial invoice and packing list.

## Timing
Send the DG declaration to the carrier at least 72 hours before the vessel cut-off. Road shipments through Batha need the DG approval number on the truck manifest.

## Not accepted
We do not book class 1 (explosives) or class 7 (radioactive) cargo. Lithium batteries (UN3480, UN3481) are accepted by sea only when packed to the carrier's instructions; by air they go to a person for review.`,
  },
  {
    key: 'sop-legalised-co',
    title: 'Legalised certificate of origin: which customers need it',
    kind: 'sop',
    text: `# Legalised certificate of origin
${NOTE}

## When it is needed
A legalised certificate of origin is needed when the customer's buyer or the destination's customs asks for it, and always for customers flagged "requires legalised documents" in Marsa (Oasis Medical Supplies and Emirates Medical Devices).

## How
The shipper gets the certificate from its chamber of commerce, then the embassy of the destination country legalises it. Allow 5 working days. Ask the shipper for the legalised original before the vessel sails; a scan is not enough for customs.

## Chasing
The Shipment Controller chases a missing legalised certificate 7 days before arrival.`,
  },
  {
    key: 'sop-reefer-pti',
    title: 'Reefer pre-trip inspection',
    kind: 'sop',
    text: `# Reefer pre-trip inspection
${NOTE}

Before a reefer container is loaded, the carrier's pre-trip inspection (PTI) report must show the set point, the ventilation setting and a passed test.

## Set points
Frozen food is carried at -18 °C. Chilled fruit and vegetables at +2 to +4 °C unless the customer's rule says otherwise. Never accept a container whose PTI is older than 48 hours.

## On arrival
Download the temperature log within 24 hours of discharge and send it to the consignee if they ask.`,
  },
  {
    key: 'sop-batha',
    title: 'Batha border crossing checklist',
    kind: 'sop',
    text: `# Batha border crossing checklist
${NOTE}

Road shipments from the UAE into Saudi Arabia cross at Batha (Al Ghuwaifat on the UAE side).

## Before the truck leaves
- Commercial invoice and packing list in Arabic or bilingual, stamped by the shipper.
- Certificate of origin (GCC origin for duty exemption).
- Saudi customs broker appointed and the FASAH declaration filed.

## Timing
Plan 1 to 2 days for clearance at Batha. Trucks waiting longer than 24 hours are charged waiting time by the haulier; bill it to the customer as WAITING.`,
  },
  {
    key: 'sop-do-release',
    title: 'Delivery order release at Jebel Ali',
    kind: 'sop',
    text: `# Delivery order release at Jebel Ali
${NOTE}

The carrier releases the delivery order (DO) when the original bill of lading is surrendered (or a telex release or seaway bill is confirmed) and the carrier's local charges are paid.

## Free time
Standard free time at Jebel Ali is 4 days for storage and 10 days for container detention, unless the booking says otherwise. A DO extension is charged by the carrier per day after free time; bill it to the customer as DO.

## Who does it
Operations asks for the DO as soon as the arrival notice comes in, and books the truck only once the DO is in hand.`,
  },
  {
    key: 'sop-damage-claim',
    title: 'Handling a damaged cargo claim',
    kind: 'sop',
    text: `# Handling a damaged cargo claim
${NOTE}

1. Ask the consignee to note the damage on the delivery note before signing and to take photos.
2. Notify the carrier in writing within 3 days of delivery (sea) or 14 days (air), even before the amount is known.
3. Collect the commercial invoice, packing list, photos and the survey report.
4. The account manager decides whether to appoint a surveyor; above AED 20,000 a surveyor is always appointed.

Never admit liability in writing to the customer.`,
  },
  {
    key: 'sop-air-export-dxb',
    title: 'Air export documents from DXB',
    kind: 'sop',
    text: `# Air export documents from DXB
${NOTE}

An air export from Dubai needs the commercial invoice, the packing list, the shipper's letter of instruction and the export declaration filed by our customs broker.

## Cut-off
Cargo must reach the Dnata cargo terminal 4 hours before the flight's cut-off. Dangerous goods need 24 hours and the shipper's DG declaration signed by a trained person.

## Charges
Origin handling and documents at DXB are AED 350 per shipment (see Settings › Local charges).`,
  },
  {
    key: 'sop-demurrage-billing',
    title: 'Demurrage and detention: free time and how to bill',
    kind: 'sop',
    text: `# Demurrage and detention
${NOTE}

Demurrage is charged by the port or carrier while the full container stays in the port after free time. Detention is charged while the container is outside the port and not returned empty.

## Billing
Both are real costs on the shipment and must be billed to the customer at cost plus 10%, under the STORAGE charge code, unless the quote was all-in and said so. The Cost Controller flags any storage cost not billed.

## Disputes
If the customer disputes a demurrage charge, the account manager reviews the carrier's invoice and the free time on the booking before replying.`,
  },
  {
    key: 'rule-al-majid',
    title: 'Al Majid Trading: how they like quotes',
    kind: 'customer_rule',
    organization: 'al_majid',
    text: `# Al Majid Trading
Address the purchasing contact as "Mr. Hassan". Quotes are signed by Faisal Rahman. Al Majid usually picks the cheapest option, so list it first. Their margin floor is 10%: anything lower needs a manager.`,
  },
  {
    key: 'rule-al-noor',
    title: 'Al Noor Trading: certificate of origin',
    kind: 'customer_rule',
    organization: 'al_noor',
    text: `# Al Noor Trading
Every Al Noor shipment needs a certificate of origin, even when the buyer does not ask. Mombasa deliveries need the import declaration form (IDF) number from the consignee before the vessel sails.`,
  },
  {
    key: 'rule-oasis',
    title: 'Oasis Medical Supplies: legalised documents',
    kind: 'customer_rule',
    organization: 'oasis',
    text: `# Oasis Medical Supplies
All documents must be legalised: certificate of origin and commercial invoice. Medical devices need the Ministry of Health import permit number on the commercial invoice. Remind the shipper in every chase.`,
  },
  {
    key: 'rule-horizon',
    title: 'Horizon Foods: reefer instructions',
    kind: 'customer_rule',
    organization: 'horizon',
    text: `# Horizon Foods
Frozen meat from Santos travels at -20 °C, not the standard -18 °C. Send Daniel Costa the temperature log after every reefer discharge without waiting to be asked. Nairobi door deliveries need 2 days' notice to the consignee.`,
  },
  {
    key: 'rule-gulf-steel',
    title: 'Gulf Steel Works: breakbulk',
    kind: 'customer_rule',
    organization: 'gulf_steel',
    text: `# Gulf Steel Works
Breakbulk steel coils need lashing photos before loading and a weight certificate per coil. The draft B/L must show the gross weight per coil; check it against the packing list before it is final.`,
  },
  {
    key: 'rule-zenith',
    title: 'Zenith Electronics: batteries',
    kind: 'customer_rule',
    organization: 'zenith',
    text: `# Zenith Electronics
Laptops and phones from Shenzhen contain lithium batteries: ask the shipper for the battery test summary (UN38.3) for every air shipment. Zenith wants quotes in USD.`,
  },
  {
    key: 'rule-desert-rose',
    title: 'Desert Rose Cosmetics: air exports',
    kind: 'customer_rule',
    organization: 'desert_rose',
    text: `# Desert Rose Cosmetics
Perfumes are flammable liquids (class 3): every air export needs the MSDS and a DG declaration. Almaty deliveries need the consignee's EAEU conformity certificate.`,
  },
  {
    key: 'rule-al-fajr',
    title: 'Al Fajr Building Materials: correspondence and tiles',
    kind: 'customer_rule',
    organization: 'al_fajr',
    text: `# Al Fajr Building Materials
Write to Al Fajr in Arabic. Ceramic tiles are heavy: a 20' container takes at most 24 tonnes of tiles; book 20' containers, not 40'.`,
  },
  {
    key: 'rule-emirates-medical',
    title: 'Emirates Medical Devices: permits',
    kind: 'customer_rule',
    organization: 'c_emiratesmedicaldevic',
    text: `# Emirates Medical Devices
Legalised certificate of origin on every shipment. Imports need the Ministry of Health permit before arrival; without it the cargo stays in customs storage.`,
  },
  {
    key: 'rule-al-barsha',
    title: 'Al Barsha Spices: phytosanitary',
    kind: 'customer_rule',
    organization: 'c_albarshaspices',
    text: `# Al Barsha Spices
Spices from Mumbai need a phytosanitary certificate and a certificate of origin. Fumigation certificates are needed for wooden pallets.`,
  },
  {
    key: 'rule-fresh-valley',
    title: 'Fresh Valley Produce: cold chain',
    kind: 'customer_rule',
    organization: 'c_freshvalleyproduce',
    text: `# Fresh Valley Produce
Chilled fruit travels at +2 °C. Certificate of origin on every shipment. Deliveries to their Al Aweer warehouse only between 05:00 and 11:00.`,
  },
  {
    key: 'rule-crescent-auto',
    title: 'Crescent Auto Parts: used parts',
    kind: 'customer_rule',
    organization: 'c_crescentautoparts',
    text: `# Crescent Auto Parts
Used engines and gearboxes need a pre-shipment inspection certificate. Batteries in used parts are removed before shipping.`,
  },
];
