# 03 — Freight domain primer

> Where this document and docs/DECISIONS.md differ, DECISIONS.md wins.

This primer is for an engineer with no freight background. It explains the business words, the documents, the numbers and the maths that Marsa's code must get right.

Labels used in this document:

- **[Firm]**: industry standard. Code it as written.
- **[Default]**: common practice. Code it as a configurable default in the country pack or tenant settings.
- **[Uncertain]**: verify with a real client or an official source before relying on it. Never hard-code these.

All tenant-specific numbers (charges, tolerances, rates, VAT categories) are settings. The values here only seed the demo and give sensible defaults.

---

## 1. Who is who

| Actor | What they do | In Marsa |
|---|---|---|
| **Shipper** | Sends the goods (the exporter, often the seller) | `organizations.kind = 'shipper'`; often also the customer on exports |
| **Consignee** | Receives the goods (the importer, often the buyer) | `organizations.kind = 'consignee'`; often the customer on imports |
| **Notify party** | Told when goods arrive (often the consignee or its broker) | Field on B/L |
| **Freight forwarder** | Organises the transport. Buys space from carriers and resells it with a margin; handles documents, customs, local delivery | Our client, the **tenant** (e.g. Kanzara Cargo Services) |
| **Carrier** | Physically moves the cargo: shipping line (Maersk, MSC), airline (Emirates SkyCargo), trucking company | `organizations.kind = 'carrier'` |
| **Overseas partner agent** | Another forwarder abroad who handles the other end (pickup in China, delivery in Kenya). In freight, "agent" means this company, never our software | `organizations.kind = 'partner_agent'` |
| **Customs broker** | Licensed to file customs declarations. Many UAE forwarders hold this licence in-house | Marsa never files declarations (product rule) |
| **Customer** | Whoever pays the forwarder: shipper, consignee or a third party, depending on Incoterms (section 7) | `shipments.customer_id`, `quotes.customer_id` |

A **job** or **file** is the forwarder's internal record of one shipment. In Marsa it is a `shipments` row with a reference like `KCS-10318`.

---

## 2. Transport modes

| Mode | Code | How it is priced | Notes |
|---|---|---|---|
| Air | `air` | Per kg of **chargeable weight**, with weight breaks and a minimum charge | Fast and expensive. Main documents: AWB / HAWB |
| Sea, full container (FCL) | `sea_fcl` | Per container (20', 40', 40' high cube, reefer) | The customer rents the whole box |
| Sea, less than container (LCL) | `sea_lcl` | Per **revenue ton** (W/M, see section 5.2), with a minimum | Cargo shares a container with others (consolidation) |
| Road | `road` | Per truck (FTL) or per kg / cbm (LTL, part load) | GCC trucking is common: Jebel Ali → Riyadh, Dammam, Muscat, Doha. Border crossings (e.g. Al Ghuwaifat, Batha) add delays and documents |

**Direction** (`shipments.direction`):

- **export**: goods leave the UAE;
- **import**: goods arrive in the UAE;
- **cross_trade**: goods move between two other countries and the Dubai forwarder organises it, which is common for Dubai re-export hubs.

---

## 3. Documents

### 3.1 The documents and their key fields

**Bill of Lading (B/L)**: the sea transport contract, the receipt for the goods, and (if negotiable) the title to the goods.

- **Master B/L (MBL):** issued by the shipping line to the forwarder.
- **House B/L (HBL):** issued by the forwarder to its customer.
- **Sea waybill:** a non-negotiable version, used when no title transfer is needed.
- **Draft B/L:** sent for checking before the final is issued. This is the moment to catch mistakes cheaply, which is why the Documentation Officer is valuable.
- **Key fields:** B/L number, carrier, shipper, consignee, notify party, vessel, voyage, port of loading, port of discharge, place of receipt and place of delivery, container numbers with seal numbers and container type, number and type of packages, gross weight (kg), volume (cbm), description of goods, HS codes (if shown), freight terms (prepaid or collect), issue date, shipped-on-board date, number of originals.

**Air Waybill (AWB)**: the air transport contract (not negotiable).

- **Master AWB (MAWB):** from the airline to the forwarder.
- **House AWB (HAWB):** from the forwarder to the customer.
- **Key fields:** AWB number, HAWB number, shipper, consignee, airport of departure, airport of destination, routing and flights, number of pieces, gross weight, chargeable weight, dimensions, nature of goods, rate class, charges (prepaid or collect), issue date.

**Commercial Invoice (CI)**: the seller's bill to the buyer. Customs use it to value the goods.

- **Key fields:** invoice number and date, seller, buyer, consignee, currency, Incoterm, line items (description, HS code, quantity, unit, unit price, amount, country of origin), subtotal, freight, insurance, total, and sometimes net and gross weight and package count.

**Packing List (PL)**: what is physically in each package.

- **Key fields:** reference number and date, shipper, consignee, package marks, package type and count, net and gross weight per package and in total, dimensions, total volume (cbm), and sometimes container numbers.

**Certificate of Origin (CoO)**: states where the goods were made. Issued by a chamber of commerce, and sometimes legalised by an embassy.

- **Key fields:** certificate number, issuing body, exporter, consignee, country of origin, transport details, goods with HS code, quantity and weight, the invoice reference it relates to, issue date, legalisation stamps.

**Arrival Notice**: sent by the carrier or destination agent before arrival. It announces the ETA and the charges payable to release the cargo.

- **Key fields:** carrier, B/L number, vessel and voyage, ETA, port of discharge, containers, free time (days), charges, consignee.

**Delivery Order (DO)**: issued by the carrier or its agent once charges are paid, so that the cargo or container can be collected from the port.

- **Key fields:** DO number, B/L number, containers, valid-until date, issued to, releasing party.

**Supplier invoice**: a bill to the forwarder from a carrier, partner agent, trucker or port service provider. The Accounts Payable Officer processes these.

- **Key fields:** supplier, supplier tax number (TRN), invoice number, invoice date, due date, currency, line items with VAT rate and VAT amount, subtotal, VAT total, total, and references to shipments (B/L, container or job numbers).

**Other document types Marsa tracks** (values of `documents.doc_type`, DECISIONS D26):

- **Booking confirmation** (`booking_confirmation`): the carrier's confirmation of space: booking number, vessel/flight, ETD, cut-off times, equipment.
- **Shipper's B/L instructions** (`shipping_instructions`): the shipper's instructions for how the B/L should read (parties, marks, description, weights).
- **Export declaration** (`export_declaration`): the customs export (or exit/entry) declaration lodged by a licensed broker. Marsa only records that it was received; it never files it.
- **Permit** (`permit`): a licence or permit for regulated goods (e.g. chemicals, food, telecom equipment).
- **Insurance certificate** (`insurance_certificate`): proof of cargo insurance: insured value, policy number, shipment reference.
- **Truck consignment note / CMR** (`road_consignment_note`): the road transport document for GCC trucking.

### 3.2 What must agree with what (the cross-check matrix)

This is the core of the Documentation Officer's deterministic checks (`checks.kind = 'doc_crosscheck'`). For each field, compare every document that has it. Tolerances come from tenant settings: the authoritative defaults are in the RulesSchema in `02-features.md` §2.2 (`documents.*`); the tolerance column below repeats those defaults for convenience. Pass/fail is decided by code only, never by AI.

| Field | Documents compared | Comparison rule | Default tolerance |
|---|---|---|---|
| Shipper name | B/L, CI, PL, CoO | Normalised fuzzy match (case, punctuation, legal suffixes like LLC, FZE, FZCO, Co., Ltd stripped) | Similarity ≥ `nameMatch.matchAt` 0.92 = match; ≥ `warnAt` 0.80 = warn; else fail [Default] |
| Consignee name | B/L, CI, PL, CoO, Arrival notice | Same as shipper | Same as shipper [Default] |
| Gross weight (kg) | B/L, PL, AWB, Arrival notice, CI (if shown) | Numeric | mismatch if difference > max(0.5% of the larger value, 5 kg) (`weightTolerance`) [Default] |
| Number of packages | B/L, PL, AWB (pieces), CI (if shown) | Exact integer | 0 |
| Package type | B/L, PL | Normalised (PLT = pallet, CTN = carton) | Exact after normalising |
| Container numbers | B/L, PL, Arrival notice, DO | Exact after normalising (uppercase, no spaces or dashes). Every container on one document must appear on the others | 0 |
| Seal numbers | B/L, PL | Exact after normalising | 0 |
| Volume (cbm) | B/L, PL | Numeric | mismatch if difference > max(1% of the larger value, 0.05 cbm) (`volumeTolerance`) [Default] |
| Goods description | B/L, CI, PL, CoO | Deterministic: normalised containment or token similarity ≥ 0.8 = match, else warn (never fail on description alone). No AI in the pass/fail decision | Warn only |
| HS codes | CI, CoO, B/L (if shown) | First 6 digits must match. National digits beyond 6 may differ | 6-digit exact |
| Country of origin | CI, CoO | Exact (ISO country) | 0 |
| Invoice reference | CoO vs CI number | Exact after normalising | 0 |
| Port of loading / discharge | B/L, booking, Arrival notice | UN/LOCODE equality | 0 |
| Vessel / voyage | B/L, Arrival notice | Normalised equality | Warn only |
| B/L number | B/L, Arrival notice, DO, supplier invoices | Exact after normalising | 0 |
| CI total = sum of lines (+ freight + insurance where listed) | CI | Arithmetic | 0.01 in invoice currency |

**Demo example (KCS-10342):** the draft B/L says 18,400 kg and the packing list says 18,040 kg. The difference is 360 kg, which is 1.96% of 18,400. That is above the tolerance (max(0.5% × 18,400 = 92 kg, 5 kg) = 92 kg), so it is flagged `fail`, severity `warn`, before the B/L is final. The likely cause is two swapped digits. The plain-English message should say so: "Draft B/L shows 18,400 kg but the packing list shows 18,040 kg (360 kg difference). Looks like two digits swapped. Please confirm before the B/L is final."

**Rules for the checker:**

- Confidence handling follows the single threshold table in `06-ai-layer.md` §8.3 (≥ 0.85 accepted; 0.60–0.85 used but a resulting mismatch is downgraded to `warn`; < 0.60 not used, the document goes to `needs_review` instead of producing a false mismatch).
- A field missing from one document is not a mismatch and produces **no** check row (the missing-document case is handled by document requirements, not by checks).
- Weights in tonnes or lbs are converted to kg before comparing (1 lb = 0.45359237 kg [Firm]; 1 t = 1,000 kg).

---

## 4. Reference number formats and validation

Validators live in `packages/core/src/refs/`. Each validator returns `{ valid, normalized, reason }`.

- A failed check digit lowers extraction confidence and raises a `warn`. It never silently "corrects" the number.
- Extracted references are also matched with regexes over email subjects and bodies (Operations Coordinator), before any AI call.

### 4.1 Container number (ISO 6346) [Firm]

Format: 4 letters plus 7 digits, for example `CSQU3054383`.

| Characters | Meaning |
|---|---|
| 1–3 | Owner code (assigned by BIC) |
| 4 | Equipment category: `U` = freight container, `J` = detachable equipment, `Z` = trailer/chassis |
| 5–10 | Serial number (6 digits) |
| 11 | Check digit |

Regex for finding candidates in text: `\b[A-Z]{3}[UJZ]\s?-?\d{6}\s?-?\d\b`. Normalise by removing spaces and dashes.

**Check digit algorithm:**

1. Convert each letter to a number:

   | | | | | | | | | | | | | |
   |---|---|---|---|---|---|---|---|---|---|---|---|---|
   | A=10 | B=12 | C=13 | D=14 | E=15 | F=16 | G=17 | H=18 | I=19 | J=20 | K=21 | L=23 | M=24 |
   | N=25 | O=26 | P=27 | Q=28 | R=29 | S=30 | T=31 | U=32 | V=34 | W=35 | X=36 | Y=37 | Z=38 |

   Multiples of 11 (11, 22, 33) are skipped. Digits keep their own value.
2. Multiply the value at position *i* (counting from 0, left to right, first 10 characters) by 2^*i*. The weights are 1, 2, 4, 8, …, 512.
3. Add them up and take the sum mod 11. If the result is 10, the check digit is 0.

**Worked example:** `CSQU305438` → C13×1 + S30×2 + Q28×4 + U32×8 + 3×16 + 0×32 + 5×64 + 4×128 + 3×256 + 8×512 = 6185. 6185 mod 11 = 3, so the full number is `CSQU3054383` (valid).

**Important for the demo seed (DECISIONS D27):** the mockups show containers `MSKU 4821937` and `MSCU 6612084`; both fail the check digit (MSKU482193: sum 4840, mod 11 = 0 → valid `MSKU4821930`; MSCU661208: sum 5096, mod 11 = 3 → valid `MSCU6612083`). The seed and UI use `MSKU4821930` and `MSCU6612083`. The mockup numbers are kept as negative test cases for the validator.

### 4.2 Air Waybill number [Firm]

Format: 3-digit airline prefix, a dash, then 8 digits, for example `176-12345675`. The 8th digit is a check digit: the first 7 serial digits taken as one integer, mod 7.

Example: 1234567 mod 7 = 5, so `176-12345675` is valid.

Regex: `\b\d{3}[-\s]?\d{4}\s?\d{4}\b`. Use it with the check digit to avoid false positives on phone numbers.

Common prefixes (seed a lookup table; verify per airline): Emirates SkyCargo 176, Qatar Airways Cargo 157, Etihad Cargo 607, Lufthansa Cargo 020, Turkish Cargo 235, Saudia Cargo 065 [Default, verify].

The HAWB is the forwarder's own format, with no standard check digit. Treat it as free text matched by the tenant's prefix pattern (a setting).

### 4.3 UN/LOCODE [Firm]

Format: 5 characters, a 2-letter ISO country code plus 3 alphanumerics (letters, or digits 2–9), for example `AEJEA`. Ship a bundled subset of the UN/LOCODE list (ports and airports for GCC, India, China, Europe, East Africa, plus major hubs) in `packages/core/data/locodes.json`, with names and aliases.

Seed examples:

| Code | Place |
|---|---|
| AEJEA | Jebel Ali |
| AEDXB | Dubai |
| AEAUH | Abu Dhabi |
| AESHJ | Sharjah |
| CNNGB | Ningbo |
| CNSHA | Shanghai |
| DEFRA | Frankfurt |
| INMUN | Mundra |
| INNSA | Nhava Sheva |
| SARUH | Riyadh |
| SAJED | Jeddah |
| SADMM | Dammam |
| QADOH | Doha |
| OMMCT | Muscat |
| KENBO | Nairobi |
| KEMBA | Mombasa |

Al Maktoum airport (DWC) and Khalifa Port codes: [Uncertain, verify in the official list].

Airports are often written as IATA 3-letter codes (DXB, FRA, DOH). Keep an IATA → LOCODE alias map.

### 4.4 B/L numbers [Default, heuristic only]

There is no universal format. Many carriers prefix their SCAC code. Use these patterns only to boost confidence and to guess the carrier, never to reject a number.

| Carrier | Prefix seen on B/Ls |
|---|---|
| Maersk | MAEU (or 9-digit numeric) |
| MSC | MEDU |
| CMA CGM | CMDU |
| Hapag-Lloyd | HLCU |
| ONE | ONEY |
| Evergreen | EGLV |
| COSCO | COSU |

### 4.5 Other references

- **Booking numbers:** carrier-specific free text.
- **Tenant job references:** tenant prefix plus number, for example `KCS-10318`. The pattern is configurable per tenant.
- **Quote numbers:** `Q-` plus a number.
- **Supplier invoice numbers:** free text, unique per supplier.

---

## 5. Units and pricing maths

All of this is pure code in `packages/core/src/freight/` with exhaustive unit tests. AI never computes these numbers.

### 5.1 Air chargeable weight [Firm, divisor Default]

1. Volumetric weight per piece = L × W × H (cm) ÷ 6000 [Default; 6000 is the IATA standard, courier/express often uses 5000]. Multiply by the quantity of identical pieces.
2. Chargeable weight = max(total actual gross weight, total volumetric weight).
3. Round up to the next 0.5 kg [Default, configurable: 0.5 or 1 kg].
4. Convert inches to cm (× 2.54) and lbs to kg first. Round dimensions to the nearest cm before computing [Default].

**Worked example (demo quote Q-1194):** 3 pallets of 120 × 80 × 100 cm, 420 kg total actual weight.

- One pallet: 120 × 80 × 100 = 960,000 cm³ ÷ 6000 = 160 kg volumetric.
- Three pallets: 3 × 160 = 480 kg volumetric.
- Actual weight: 420 kg.
- Chargeable weight = max(420, 480) = **480 kg**. It is already a multiple of 0.5, so no rounding is needed.
- Volume: 0.96 cbm per pallet, 2.88 cbm total.

### 5.2 Sea LCL revenue tons (W/M) [Firm]

Revenue tons = max(gross weight in tonnes, volume in cbm), because 1 cbm is treated as equal to 1,000 kg. Many tariffs apply a minimum of 1 revenue ton [Default].

Example: 2,000 kg and 5.2 cbm → max(2.0, 5.2) = 5.2 W/M.

### 5.3 Road part loads [Default, Uncertain]

Ratios vary by trucker. A common one is 1 cbm = 333 kg. Make the ratio a setting per rate sheet. Full truck loads (FTL) are priced per truck type.

### 5.4 FCL containers [Firm types, approximate capacities]

| Type code | Name | Internal volume (approx.) | Typical max payload (approx.) |
|---|---|---|---|
| 20GP | 20' standard | 33 cbm | ~25–28 t |
| 40GP | 40' standard | 67 cbm | ~26–28 t |
| 40HC | 40' high cube | 76 cbm | ~26–28 t |
| 20RF / 40RF | Reefer (refrigerated) | less than the dry equivalent | lower |
| 20OT / 40OT, 20FR / 40FR | Open top, flat rack (out-of-gauge cargo) | n/a | n/a |

Capacities are indicative only. Use them for sanity checks (warn if a declared weight exceeds the typical payload), never for pricing.

### 5.5 Air weight breaks and minimum charge [Firm structure]

Air rates are quoted per kg by weight band:

| Break | Meaning |
|---|---|
| M | Minimum charge (a flat amount) |
| N | Normal rate, under 45 kg |
| +45 | 45 kg and above |
| +100 | 100 kg and above |
| +300 | 300 kg and above |
| +500 | 500 kg and above |
| +1000 | 1,000 kg and above |

**Rule:**

1. Take the rate of the band the chargeable weight falls into.
2. Also compute the charge at the next band's minimum weight and rate (the "break point" rule) [Firm, standard practice].
3. Charge the lower of the two. Never charge less than M.

**Example (illustrative lane, not the demo's DXB→FRA rates):** chargeable weight is 900 kg, the +500 rate is AED 7.40/kg and the +1000 rate is AED 6.50/kg.

- 900 × 7.40 = AED 6,660.00.
- 1,000 × 6.50 = AED 6,500.00.
- Charge AED 6,500.00, priced as 1,000 kg at the +1000 rate. The breakdown must show this.

Rates here are illustrative. Store the bands in `rates.breaks`. The demo's Q-1194 rates (DXB→FRA) are seeded exactly as listed in `09-demo.md` §1.5, with breaks chosen so the break-point rule does not change the 480 kg price (DECISIONS D3).

### 5.6 Surcharges [Firm concept, Default amounts]

Surcharges are added on top of the base rate. Each has a basis: per kg, per container, per shipment, or a percentage of freight.

| Surcharge | Applies to | What it is |
|---|---|---|
| FSC | Air | Fuel surcharge |
| SSC | Air | Security surcharge |
| BAF | Sea | Bunker (fuel) adjustment factor |
| CAF | Sea | Currency adjustment factor |
| PSS | Sea | Peak season surcharge |
| War risk / emergency risk surcharge | Air and sea | Added by carriers in unsettled periods |
| Low sulphur surcharge | Sea | Carrier fuel-related charge |

Store surcharges with the rate (`rates.surcharges`) or as tenant local charges. The pricing engine lists each one as a separate line in the quote option, with its basis and quantity.

### 5.7 Building a quote option (summary of the pricing engine)

```
lines = base freight (by unit and breaks, break-point rule, minimum charge)
      + surcharges on the rate
      + origin local charges (if the service scope includes origin)
      + destination local charges (if scope includes destination)
      + extra services requested (customs clearance, delivery, insurance)
cost_total = sum(line.cost)
sell lines = apply margin rules (most specific scope wins: lane > customer > mode > default)
margin = sell_total - cost_total
markup_percent = margin / cost_total          (shown on quotes; the mockup's "14%": 714 / 5,102)
gross_margin_percent = margin / sell_total    (shown in shipment financials and reports)
check: markup_percent >= margin floor (tenant rule, markup basis) else check 'quote_rules' fail → approval needs manager
VAT per line by vat_category (country pack)
currency: convert with the tenant FX table (manual setting, dated) if rate currency ≠ quote currency
```

Always label which of the two percentages a screen shows ("markup" vs "gross margin"); `packages/core` exposes both and never mixes them.

Rounding (DECISIONS D1): sell lines are computed in fils without rounding. Each option **total** is rounded to the nearest `roundSellTo` (default AED 1), half up. The rounding difference is absorbed into the base freight line, so the lines always add up exactly to the total. Margin = rounded total − cost total. Any per-line rounding is display-only and never changes the total.

Worked example (Q-1194): option B cost 5,102 × 1.14 = 5,816.28 → **AED 5,816**, margin 714, markup 714 / 5,102 = 14.0%. Option A cost 5,870 × 1.14 = 6,691.80 → **AED 6,692**, margin 822, markup 14.0%.

---

## 6. Shipment lifecycle

This matches `shipments.stage` in 05-data-model:

```
quoted → booked → documents_pending → in_transit → arrived → customs → delivered → closed
                                    (any stage) → cancelled
```

| Stage | What it means | Typical trigger |
|---|---|---|
| `quoted` | An enquiry/quote exists for a likely shipment; no booking yet (e.g. KCS-10377 in the demo) | Quote linked to a shipment record |
| `booked` | Space confirmed with the carrier | Booking confirmation email |
| `documents_pending` | Waiting for the shipper's documents before departure or B/L issue | Booking done, documents not all received |
| `in_transit` | Cargo departed | B/L or AWB issued with an on-board date, or departure notice |
| `arrived` | At the destination port or airport | Arrival notice, or ATA reached |
| `customs` | Customs clearance in progress | Declaration lodged, or "customs papers requested" |
| `delivered` | Handed to the consignee | POD (proof of delivery) received |
| `closed` | All costs in, customer billed, file closed | Cost Controller check done and user closes the file |

Exports, imports and road differ in which stages matter (an export handled only to the port may end at `in_transit`, then `closed`). Allowed transitions are a table in code, and any skip must be explicit. `status_flag` (`ok`, `attention`, `blocked`) is separate from the stage. It is set by open checks and missing required documents.

---

## 7. Incoterms basics (Incoterms 2020) [Firm]

Incoterms decide who pays for which part of the journey, and so who the forwarder bills for which charges.

| Term | Seller pays up to… | Buyer pays from… | Who usually books main freight |
|---|---|---|---|
| EXW (Ex Works) | Goods ready at seller's premises | Everything, including pickup | Buyer |
| FCA (Free Carrier) | Handing to buyer's carrier at a named place | Main carriage onward | Buyer |
| FAS / FOB (sea only) | Alongside / on board the vessel at origin port | Main freight onward | Buyer |
| CFR / CPT | Main freight to destination port / place | Destination charges, import | Seller |
| CIF / CIP | As CFR / CPT plus insurance | Destination charges, import | Seller |
| DAP / DPU | Delivered to named place (DPU: unloaded) | Import clearance and duties | Seller |
| DDP | Everything including import duties and taxes | Nothing | Seller |

Why Marsa cares:

- The Pricing Officer includes origin and destination charges according to the Incoterm and the service scope requested.
- The Cost Controller checks that charges are billed to the right party.
- If the Incoterm is missing from a quote request, list it in `missingInfo` and quote port-to-port with a note.

---

## 8. Default document requirement templates

**This is the single source of truth for requirement templates (DECISIONS D26).** `02-features.md` and the seed refer to this table. The templates generate `document_requirements` rows when a shipment is created (and, for rows marked "added at", when the shipment reaches that stage). They are country-pack defaults (`packages/core/src/country/ae.ts`), editable per tenant and per shipment.

Columns:

- **doc_type**: a value of `documents.doc_type`.
- **required_for_stage**: a valid `shipments.stage` (`quoted`, `booked`, `documents_pending`, `in_transit`, `arrived`, `customs`, `delivered`, `closed`). The document must be received before the shipment can move past this stage without a warning.
- **due_offset**: when the document is due, relative to a shipment date: `ETD-48h`, `ETA-72h`, `booking+24h`, etc. Used to compute `document_requirements.due_at` and the chase timing. Default offsets come from `documents.chaseLeadTimeHours` in the RulesSchema.
- **Required**: ● = always; ○ = only when the condition in brackets is true (a shipment field, a setting, or an organization flag decides).

**Sea FCL / LCL export (from UAE):**

| Document | doc_type | required_for_stage | due_offset | Required |
|---|---|---|---|---|
| Booking confirmation | `booking_confirmation` | booked | booking+24h | ● |
| Commercial invoice | `commercial_invoice` | documents_pending | ETD-48h | ● |
| Packing list | `packing_list` | documents_pending | ETD-48h | ● |
| Shipper's B/L instructions | `shipping_instructions` | documents_pending | ETD-48h | ● |
| Certificate of origin | `certificate_of_origin` | documents_pending | ETD-48h | ○ (destination or customer requires: `organizations.flags.requiresCertificateOfOrigin`) |
| Export declaration (by broker) | `export_declaration` | documents_pending | ETD-24h | ● (tracked as received only, never filed by Marsa) |
| Permit (regulated goods) | `permit` | documents_pending | ETD-48h | ○ (`is_hazardous` or regulated commodity) |
| Insurance certificate | `insurance_certificate` | documents_pending | ETD-24h | ○ (shipment insured: CIF/CIP or insurance bought) |
| Draft B/L (approved) | `bill_of_lading` with `is_draft = true` | in_transit | ETD-24h | ● |
| Final B/L / sea waybill | `bill_of_lading` or `sea_waybill` | in_transit | ETD+48h | ● |

**Sea FCL / LCL import (into UAE):**

| Document | doc_type | required_for_stage | due_offset | Required |
|---|---|---|---|---|
| Booking confirmation | `booking_confirmation` | booked | booking+24h | ○ (we booked the main freight, e.g. EXW / FCA / FOB imports) |
| B/L copy (or telex release / sea waybill) | `bill_of_lading` or `sea_waybill` | arrived | ETA-72h | ● |
| Commercial invoice | `commercial_invoice` | customs | ETA-72h | ● |
| Packing list | `packing_list` | customs | ETA-72h | ● |
| Certificate of origin | `certificate_of_origin` | customs | ETA-72h | ○ (preferential duty, e.g. GCC origin, or `requiresCertificateOfOrigin`) |
| Arrival notice | `arrival_notice` | arrived | ETA | ● |
| Insurance certificate | `insurance_certificate` | customs | ETA-72h | ○ (shipment insured) |
| Delivery order | `delivery_order` | customs | ATA+24h | ● but **added at `arrived`** (not created at booking) |
| Permit (regulated goods) | `permit` | customs | ETA-72h | ○ (regulated commodity) |

**Worked example, KCS-10318 (sea FCL import, Ningbo → Jebel Ali, stage `in_transit`, insured, customer requires a certificate of origin, we booked the main freight):** the template yields exactly 7 requirements at the demo anchor: booking confirmation, B/L, commercial invoice, packing list, certificate of origin, arrival notice, insurance certificate. The delivery order is not yet created because the shipment has not reached `arrived`. The commercial invoice is due ETA − 72 h (ETA 29 Oct), so it is overdue-soon on 27 Oct and the Shipment Controller drafts the chase.

**Air export / import:** the same rows as sea, with `air_waybill` (MAWB / HAWB) instead of the B/L rows. No line delivery order on import (an airline release instead, tracked as `delivery_order`). `due_offset` defaults use ETD-24h / ETA-24h because air moves faster.

**Road (GCC):**

| Document | doc_type | required_for_stage | due_offset | Required |
|---|---|---|---|---|
| Commercial invoice | `commercial_invoice` | documents_pending | ETD-24h | ● |
| Packing list | `packing_list` | documents_pending | ETD-24h | ● |
| Certificate of origin | `certificate_of_origin` | documents_pending | ETD-24h | ○ (GCC origin for duty-free movement) |
| Truck consignment note / CMR | `road_consignment_note` | in_transit | ETD | ● |
| Exit / entry declarations | `export_declaration` | customs | ETA-24h | ● [Default, Uncertain, verify per border] |

The demo's KCS-10291 (road, Jebel Ali → Riyadh, at the border) shows "customs papers requested": its `export_declaration` row is `missing`.

---

## 9. UAE local charges (illustrative — confirm with each client)

Local charges are fees paid at the UAE end. They are seeded into `local_charges` for the demo tenant. **Every amount below is illustrative demo data, not market truth. Each client's real tariff is loaded during onboarding.**

| Code | Name | Basis | Demo amount (AED) | VAT category (default) |
|---|---|---|---|---|
| THC | Terminal handling charge (port) | per container | 20' 650 / 40' 950 | zero (international transport related) |
| DO | Delivery order fee | per B/L | 450 | zero |
| DOC | Documentation fee | per shipment | 200 | zero |
| CUSTOMS_CLEARANCE | Customs clearance service | per declaration | 350 | standard (local service) [Uncertain] |
| CUSTOMS_DECL_FEE | Customs declaration fee (government) | per declaration | 120 | out of scope (disbursement) [Uncertain] |
| INSPECTION | Customs/port inspection handling | per container | 300 | standard [Uncertain] |
| TRANSPORT_LOCAL | Local delivery, Jebel Ali → Dubai | per truck | 600 | standard |
| AIR_HANDLING | Airport handling | per kg (min 75) | 0.35 / kg | zero |
| STORAGE | Port/airport storage | per day after free time | varies | depends |

**Storage, demurrage and detention (simply):**

- **Storage:** paid to the port or airport for cargo sitting in its area after the free days.
- **Demurrage:** paid to the shipping line when its container stays inside the port beyond the free days.
- **Detention:** paid to the shipping line when its container is outside the port (at the customer's warehouse) beyond the free days and not returned empty in time.

These charges grow every day. They are why missing documents cost real money, and why the Shipment Controller chases early. The arrival notice lists the free time.

---

## 10. UAE VAT basics for forwarders (general guidance — confirm with a tax adviser)

- **Standard rate: 5%** [Firm]. Stored in the country pack (`ae.vat.standardRate = 0.05`), never hard-coded in logic.
- **International transport of goods, and services directly connected with it, are generally zero-rated (0%)** [Default, confirm]. Examples: freight, and handling that is part of an international movement. Purely local services, such as delivery within the UAE unrelated to an international movement or warehousing, are typically **standard-rated** [Uncertain, confirm per service].
- **Disbursements:** government fees paid on behalf of the customer (such as some customs fees) may be passed through outside the scope of VAT if the conditions are met [Uncertain].
- **Customs duty** is not VAT. GCC common customs duty is commonly 5% of CIF value, with exemptions [Default, verify]. Marsa only reads duty amounts from documents and never calculates duty.
- **Tax invoices:** UAE tax invoices must show, among other things, the words "Tax Invoice", the supplier's TRN, the date, the VAT amount and the total [Firm concept; full list per FTA rules, verify]. The Accounts Payable Officer checks for: TRN present and well-formed, the title, `vat_minor` consistent with lines × rates, and `total = subtotal + vat`.
- **TRN format:** 15 digits [Firm]. UAE TRNs commonly start with `100` [Default, use as a soft check producing `warn`, not `fail`]. A missing TRN on a VAT-charging UAE supplier invoice is a `fail` (demo: Desert Logistics INV-5521).
- **Foreign suppliers:** invoices from overseas partners usually carry no UAE VAT and no TRN. That is normal: no flag. The UAE reverse-charge mechanism may apply on imported services [Uncertain, out of scope for v1 checks; show as info].
- **E-invoicing:** UAE e-invoicing is planned to start for most companies in July 2027 (per the product description). Marsa does not transmit e-invoices (licensed providers only). Later it will read structured invoices alongside PDFs.

Every VAT category of every local charge and every check threshold is a tenant- or country-pack setting.

---

## 11. Saudi Arabia delta (future `sa` country pack)

Not built in v1, but the country-pack interface must make this a configuration exercise.

- **VAT 15%** [Firm]. The Saudi VAT registration number is 15 digits, starting and ending with 3 [Default, verify].
- **ZATCA e-invoicing ("Fatoora")** [Firm concept, verify the details at build time]:
  - Phase 1: invoices must be generated electronically.
  - Phase 2 (integration, rolled out in waves): B2B standard tax invoices are XML (UBL 2.1) and cleared through ZATCA's platform, typically shared as PDF/A-3 with the XML embedded.
  - Simplified (B2C) invoices carry a QR code, with TLV data encoded in base64.
  - **Impact on the Accounts Payable Officer:** validate the VAT number format, the presence of the QR code, the 15% arithmetic and the required fields.
- **SABER:** the SASO platform that issues product conformity and shipment certificates for regulated goods. It becomes a document requirement for imports into KSA [Firm concept].
- **FASAH:** Saudi Arabia's national single window for customs clearance. Replaces Dubai Trade / Mirsal references in requirement templates [Firm concept].
- **Working week:** Sunday–Thursday (weekend Friday–Saturday). The UAE weekend is Saturday–Sunday. Briefs and schedules follow the tenant calendar.
- **Currency:** SAR. **Data location:** a separate deployment in a Saudi cloud region (see 04-architecture).

Other GCC states (Oman, Qatar, Bahrain, Kuwait) have their own VAT status and rates [Uncertain]. The GCC road template must not assume VAT rules from the UAE pack.

---

## 12. Glossary

| Term | Meaning |
|---|---|
| ATA / ATD | Actual time of arrival / departure |
| AWB / MAWB / HAWB | Air waybill / master / house |
| B/L, MBL, HBL | Bill of lading, master, house |
| BAF, CAF, PSS | Sea surcharges: bunker, currency, peak season |
| cbm | Cubic metre |
| CFS | Container freight station, where LCL cargo is consolidated or split |
| Chargeable weight | Weight used for air pricing: max(actual, volumetric) |
| CMR | Road consignment note (international road transport) |
| CoO | Certificate of origin |
| Consolidation | Combining several customers' cargo in one container or air shipment |
| Cut-off | Deadline for cargo or documents before departure |
| Demurrage / Detention | Container charges inside / outside the port after the free days (section 9) |
| DO | Delivery order |
| ETA / ETD | Estimated time of arrival / departure |
| FCL / LCL | Full / less than container load |
| Free time | Days allowed before storage, demurrage or detention start |
| FTL / LTL | Full / less than truck load |
| HS code | Harmonised System customs code for goods (6 digits international; more nationally). Marsa reads it from documents but never classifies |
| Incoterms | Rules on who pays and is responsible for what (section 7) |
| Job / file | The forwarder's record of one shipment |
| Local charges | Fees at origin or destination (THC, DO, documentation…) |
| Notify party | Party informed on arrival |
| POD | Proof of delivery |
| POL / POD (ports) | Port of loading / port of discharge (context tells which POD is meant) |
| Rate sheet | Carrier or partner price list, usually Excel |
| Reefer | Refrigerated container |
| RFQ | Request for quote |
| Revenue ton (W/M) | max(tonnes, cbm), the LCL pricing unit |
| SCAC | Standard carrier alpha code (4 letters) |
| Seal number | Number on the security seal that locks a container |
| Telex release | Carrier releases cargo without original paper B/L |
| TEU | Twenty-foot equivalent unit (a 40' = 2 TEU) |
| THC | Terminal handling charge |
| Tender | A large shipper's request to price many lanes at once, usually Excel |
| TMS | Transport management system (CargoWise, Logi-Sys…) |
| TRN | UAE tax registration number (15 digits) |
| UN/LOCODE | 5-character location code (AEJEA) |
| VGM | Verified gross mass of a packed container (required before loading) |
| Volumetric weight | L×W×H ÷ divisor; reflects space a light parcel takes |
| Weight break | Air rate band (+45, +100, …) |
