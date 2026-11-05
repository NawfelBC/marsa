# Demo script: rate procurement and Disruption Watch (5–7 minutes)

For the 10 November 2026 meetings with Peeraj Clearing & Forwarding and Royal Cargo. It runs on the
demo company (Kanzara Cargo Services) in the deployed app or on the laptop (`pnpm demo:local`, offline).
Nothing in it sends a real email: the demo outbox catches every message, and the supplier replies are
simulated (each one is badged "Simulated reply").

## Before you walk in (5 minutes, not in front of them)

1. `/ops/demo` → **Reset to canonical state** with today's date, then check the seed shows green.
2. Same page: **Offline** on if the office Wi-Fi is doubtful. **Supplier replies**: *Fast* (replies over
   about a minute) for a short meeting, *1–3 min* if you have time to talk while they arrive.
3. Laptop window 1: the app, signed in as Faisal, on **Quotes**. Window 2 (not shared): `/ops/demo`.
4. Have the Maas Cargo WhatsApp text ready: `/ops/demo` shows it under scenario 11 (**Copy the
   message**).

## Open with three questions (1 minute, before showing anything)

Ask, listen, and use their words in the rest of the demo:

1. **"How do you get rates today?"** (Who asks the lines and agents, how many, and from where?)
2. **"How long does it take?"** (From the customer's email to the quote going out, on a normal lane and
   on a DG or reefer one.)
3. **"Email or WhatsApp?"** (How do the suppliers answer: email, PDF, Excel, a WhatsApp message?)

## The demo (5–6 minutes)

### 1. An RFQ arrives (30 s)

`/ops/demo` → scenario **11, DG sea export**. In the app: Mission Control shows the email from Arabian
Building Supplies: 2 × 20′ paint, Class 3 UN1263, Jebel Ali to a door in Rotterdam, DAP.

> "A dangerous goods request. Your sheet has no rate for it, so instead of handing it to someone, the
> Procurement Officer asks your suppliers."

### 2. The leg plan and "Get fresh rates" (45 s)

Open the quote. Point at the **leg plan**: *"You need: sea freight, delivery at destination. UAE pickup
and export customs from your own tariff."*

> "It works out the legs from the incoterm: your own export customs at your own price, sea freight from
> the lines and NVOCCs, delivery from your agents in Rotterdam. Change the plan here if you do it
> differently."

Mention **Get fresh rates**: the same thing, by hand, on any open quote.

### 3. Approve the batch (45 s)

Approvals → **Ask 8 suppliers for rates: Jebel Ali → Rotterdam**. Show the list of suppliers, each with
its one-line reason ("Quoted Jebel Ali → Rotterdam sea 3 times"; the reply speed shows once a supplier
has answered our requests, as on the air job's agents: "answered 75% of requests"), and open one email: every DG fact (class, UN
number, packing group), asked all-in, written like their past requests, no signature by "AI".

> "Nothing leaves without this click. You can remove a supplier or add one."

**Approve & send**.

### 4. Replies come in (1 minute)

Back on the quote, **Supplier rates** fills as replies arrive: by email, a PDF rate sheet, an Excel sheet.
While they arrive, paste the **Maas Cargo** WhatsApp text with **Add a reply that came by WhatsApp**.

> "However they answer, it reads it. Every number is linked to the supplier's own words: click 'The
> supplier's words'. If they don't say something, it says 'not stated'. It never guesses."

### 5. The comparison and the flags (1 minute)

Point at, on the panel:

- the **all-in total in AED** per supplier (with the company's exchange rate and its date);
- the flags: **No local charges stated (THC, documents)**, **Valid only to …: our quote can't be valid
  longer**, **Routed via the east coast with a trucking leg (Khor Fakkan)**, **Disruption surcharge: War
  Risk Surcharge …**;
- **Recommended: Meridian Container Line** and its one-line reason; the job total leg by leg.

Pick another offer with **Use this offer** if they ask "what if I prefer that one?".

### 6. The quote draft (45 s)

Approvals → the quote for Arabian Building Supplies. Show: the margin from your rules, the validity no
later than the supplier's, the surcharge clause ("Surcharges a carrier announces after the date of this
quote are added as the carrier charges them"), the customer never sees who your suppliers are.

> "Your salesperson checks it and sends it. Same approval as every quote."

Silent supplier: on `/ops/demo` **Advance time**: Dhow Point never answered, its follow-up is drafted
after 4 working hours, and after a second silence it is flagged to a person.

### 7. Disruption Watch (1 minute)

`/ops/demo` → scenario **13, carrier advisory** (Meridian's war risk surcharge email). In the app:
**Shipments → Carrier advisories** → the new advisory.

> "A carrier changes something: a surcharge, a port switch. It reads the advisory, finds your open quotes
> and shipments on that carrier, and tells you the impact in AED."

Show the card ("2 open quotes, 2 shipments, 1 supplier offer affected", each with its AED impact), the carrier's own line under each change, then
Approvals: a notice to each customer and a revised quote with the surcharge at cost, drafted, waiting.
The two older Meridian advisories are there too; **Draft notices and revised quotes** on one of them if
the first one went fast.

### Close (30 s)

> "Your rates, your suppliers, your margin. It does the asking, the reading and the comparing; your
> people decide."

If they want to try: `/ops/demo` → **Try your own RFQ**, paste one of their real requests, **Send it to
the quotes inbox**. The supplier replies to it are simulated and badged so.

## What is simulated, and what not to claim

- **Supplier replies are simulated** in the demo (scripted, badged "Simulated reply"). With a real
  company they come from the suppliers to the connected mailbox.
- **Nothing is sent** in the demo: the demo outbox catches it. Live, the emails go from the company's
  own Microsoft 365 mailbox after approval.
- **Suppliers and carriers in the demo are fictional** (Meridian Container Line, Saltmarsh, Hanse,
  Maas…). Do not say they are real partners.
- **Supervised and autonomous modes are placeholders**: today a person approves every batch (co-pilot).
- **WhatsApp replies are pasted** (or a screenshot added): Marsa does not read the suppliers' WhatsApp.
- Do not claim time saved, numbers of customers, integrations with Zoho Books, Excel or a TMS (they stay
  as they are), or that Marsa scrapes carrier websites (it reads the advisories it receives or is given).
