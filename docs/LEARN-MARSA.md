# Learn Marsa

## Starting a pilot

Paid pilots use **email forwarding**: the client's staff forward emails to Marsa, and nothing needs their IT team (B102). Full clients connect Microsoft 365 instead.

1. **Create the alias in Spacemail.** On the `pilot@usemarsa.com` mailbox, add an alias for the client, e.g. `khaleej@usemarsa.com`.
2. **Create the connection in `/ops`.** Open the client under Tenants, then go to Connections › "Email forwarding (pilots)". Enter:
   - the alias;
   - the client's email domain(s), e.g. `khaleejcargo.ae`;
   - any extra addresses allowed to forward, such as the owner's Gmail.

   Only these senders are accepted, and only when their email passes authentication for their own domain (DMARC, or a DKIM signature or SPF check that matches the domain). Gmail and Outlook.com always do. A company domain with no DKIM and no SPF record is refused as "Failed authentication": ask the client's IT to add an SPF record, or allow the person's address on a provider that signs. Anything refused goes to the `Rejected` folder, and you get an alert.
3. **Send the instruction to the client's staff.** It is on Settings › Email, with a copy button:
   > Forward quote requests, shipping documents and supplier invoices to khaleej@usemarsa.com, with their attachments. Marsa files them on the right shipment within a few minutes.
4. **Test with one forwarded email.** Forward a real quote request from an allowed address. On `/ops`, press "Check forwarded mail now". Within a minute:
   - the email appears in the client's app with the original sender and "Forwarded by …";
   - the quote is priced.

   If it does not appear, check the `/ops` "Email forwarding" card. Rejected emails are listed there with the reason, and kept in the mailbox's `Rejected` folder.

**Replies during a pilot.** Marsa cannot send from the client's mailbox. An approved email shows "Ready to send from your mailbox": the person copies it or opens it in their email app, sends it, and clicks "Mark as sent". WhatsApp works as usual.

## Rate memory: reading a forwarder's past emails

Forwarders keep their prices in their mailboxes: every quote they sent and every rate a partner or carrier sent them. Marsa reads the past emails **once**, keeps each price it finds as a "remembered" rate with the email it came from, and uses it when a quote comes in for a lane that has no rate sheet. A remembered price is never sent on its own: the draft says "Price from rate memory" and the person approving must tick "I confirm this rate". Past emails never start any work: no quote, approval, chase or message comes from them.

**Two ways in.**
- **A connected mailbox** (Microsoft 365 or Gmail): Settings › Connections › Past emails › "Read the last 90 days". Marsa reads the Inbox and Sent Items, a page at a time. Progress shows in the list below.
- **An export file** (no mailbox connected, or a shadow run before the client signs up): Settings › Connections › "Import past emails", or the client's page in `/ops`. Up to 100 MB (B222), a `.zip` of `.eml` files or an `.mbox`.

**How a forwarder exports from Outlook.**
- **Outlook on the web, new Outlook, Outlook for Mac:** select the emails (or a whole folder), drag them to the desktop: they become `.eml` files. Do it for the Inbox and for Sent Items, each into a folder named like the Outlook folder, then zip both folders together. Marsa knows sent mail by the "Sent Items" folder.
- **Classic Outlook for Windows** drags emails as `.msg`, which Marsa cannot read yet. Instead: File › Open & Export › Import/Export › Export to a file › Outlook Data File (`.pst`), tick the mailbox, finish. Send the `.pst` to Nawfel, who converts it: `readpst -e -o out/ export.pst` (one `.eml` per email, in folders), then zips `out/`. `readpst` comes with `brew install libpst`.
- **Gmail:** Google Takeout › Mail gives an `.mbox`; upload it as it is (Marsa reads its Sent labels).

**What you see.** Rates › Rate memory lists every price: the lane, the price as written (USD stays USD), sold (a quote they sent) or bought (a partner's rate), who, when, until when, and a link to the email with the price highlighted. Confirm a price to add it to the sheet "Rate memory (confirmed)" (priced like any rate from then on), or Dismiss it. "Low confidence" prices are shown but never used.

## The shadow run (the sales tool)

A forwarder hands over the last 30 to 90 days of emails and gets back, in one PDF: their own rate book, what Marsa would have quoted for every request next to what they actually sent (and how long their reply took), why any request was not priced, and a short summary. Marsa prices with the forwarder's own margins: where the emails show both what they paid and what they charged on a lane, it uses that lane's usual markup; elsewhere the margins in their settings. Prices are compared in the currency the forwarder quoted. Nothing is sent and no quote is created: every request is priced in a "dry run" that cannot write.

1. Create the company in `/ops` (Tenants › New) and set its exchange rates if they quote in USD or EUR (Settings › Invoices).
2. Upload the export on its `/ops` page (Past emails and rate memory › Import past emails) and wait until the import says "Done".
3. Press "Shadow run". A few minutes later the report is listed there to download.

From a terminal the same is `pnpm shadow-run --tenant <id> --input export.zip` (writes `storage/exports/shadow-<id>.pdf`). To try it on fake data: `pnpm fixtures:export` makes a 30-day Kanzara Cargo export in `storage/generated/shadow-export/`, and `pnpm shadow-run:check` runs it end to end and scores what Marsa found against the answer key.
