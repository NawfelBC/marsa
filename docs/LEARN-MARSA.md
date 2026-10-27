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
