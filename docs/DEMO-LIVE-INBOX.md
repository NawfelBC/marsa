# Live demo inbox: "send it anything"

In a meeting, people in the room email **demo@usemarsa.com** from their phones. Within seconds Marsa
shows what arrived and what the crew did with it, with no page refresh. Nothing is ever sent to a real
person: every draft waits in Approvals, and the demo company's "sent" mail lands in the demo outbox.
Supplier replies after an approved request are simulated and badged "Simulated reply" (B259).

Decisions: B280 (the inbox, Incoming, the demo clock), B281 (a rate sheet by email), B282 (coverage).

## The day before

1. Run `pnpm demo:inbox-check` locally. It seeds a scratch database (`marsa_inbox_check`), starts the real
   worker with an in-memory mailbox, sends one guest email ("2 pallets Jebel Ali to Riyadh") and follows it
   to a priced draft, offline from recordings. It ends with `demo:inbox-check passed` in about a minute.
2. Optional, with live AI (a few cents): `pnpm --filter @marsa/worker inbox-coverage` sends the 40
   coverage requests and writes `docs/evals/live-inbox-coverage-<date>.md`. Expect at least 80% priced or sent
   to suppliers and none silent.
3. Check that the live demo is on the latest deploy: `https://usemarsa.com/api/health` shows the commit.

## Thirty minutes before the meeting

1. Sign in as the operator and open **/ops/demo**.
2. **Reset demo** (anchor "Working day, now" so the demo's today is today). The reset keeps the demo
   address, its open window and the extra senders; it removes earlier guests' emails.
3. In **Live demo inbox**:
   - Add the people you expect by address, or their company domain, under "Always allowed". A free-mail
     domain (gmail.com) is refused; add those people by address. These stay through resets.
   - Click **Open the demo inbox**. It is open to anyone whose email passes the authentication check for
     two hours, up to 30 guest emails an hour, and closes by itself. "Two more hours" extends it.
4. Send one email yourself from your phone to demo@usemarsa.com ("Quote 1x40HC Jebel Ali to Hamburg").
   Within about 15 seconds it shows on **Live › Incoming**, then its path, then "Priced draft ready for
   review" or "Supplier requests drafted for review".
5. Leave the laptop on **Live › Incoming** (`/app/live?view=incoming`) as the presenter. Inbox, Quotes and
   Approvals also refresh by themselves.

## During the meeting

- Say: "Send anything to demo@usemarsa.com: a quote request, a forward from a customer, a rate sheet."
- Each email shows as a card the moment it is stored: sender, subject, attachments. Its path follows:
  read, classified, handed to a crew member, and where it ended, with **Open →** to the draft.
- A rate sheet (Excel or PDF) becomes "Import this rate sheet?" in Approvals. Approve it, then ask someone
  to send a request on one of its lanes: the new quote is priced from it.
- An email written straight to the address (not a forward) is treated as from that person, a new customer
  to review. A forward is unwrapped to the original sender.
- If a card says "Handed to a person" or "Stuck", it says why: open it and explain that a person takes
  over. Nothing is ever lost or sent.

## If something does not show

| What you see | What to do |
| --- | --- |
| Nothing after 30 seconds | /ops: "Forwarding" card. A rejection says why: not allowed (inbox closed), authentication failed (the sender's mail server did not pass DKIM/SPF/DMARC: ask them to send from another account), hourly guest limit. "Check forwarded mail now" reads at once. |
| "Reconnecting to the live stream…" | The page reconnects by itself; reload if it stays. |
| A card stuck on "Just arrived" | /ops › Jobs: is the worker up and `message.received` running? Demo crew paused on /ops/demo? |
| Inbox shows it under another day | The demo clock: "Make it today" on /ops/demo, or reset with "Working day, now". |

## After the meeting

- **Close now** on /ops/demo (or let it close by itself).
- **Reset demo** before the next walk-in: the guests' emails go, the address and settings stay.

## How it works (for engineers)

- `forwarding.sync` reads the shared mailbox; for the demo company only, `demoSenderDecision` admits
  guests while `demo_inboxes.open_until` is in the future (B280). Anti-spoofing is unchanged (B120, B219).
- While a demo inbox is open the reader queues itself again every 12 seconds (stately queue: one reader).
- `storeInbound` writes an `inbound` crew event; `/api/live` streams it; Live › Incoming re-reads its cards
  from `/api/live/incoming`, built by `@marsa/core/incoming`.
- `pnpm demo:inbox-check` and `inbox-coverage` share `apps/worker/src/scripts/inbox-run.ts`.
