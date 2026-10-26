# Marsa for Outlook

Marsa for Outlook is a task pane that opens next to an email in Outlook. It shows what the crew did with that email: its classification, the linked shipment, and for a quote request the priced draft. From the pane, people can approve and send, insert the draft into a reply, or escalate to a manager (02 §2.15).

## How it works

- **Manifest:** served by the app at `https://<APP_URL>/addin/manifest.xml`, so every URL in it points at the deployment you install it from.
  - It runs on the mail read surface (Mailbox requirement set 1.5).
  - It asks only for `ReadItem`.
  - It adds a **Marsa** button to the message ribbon.
  - Its id is fixed (`6f1d7c2e-…`), so installing it again updates it instead of adding a second add-in.
- **Task pane:** `/addin/outlook`.
  - It reads the open email's Internet message id with Office.js and asks `/api/addin/message?id=…` for what Marsa knows about it.
  - The lookup runs only inside the signed-in user's company.
- **Sign-in (D24):**
  - There are no cookies inside Outlook. The pane opens the Office dialog at `/addin/outlook/sign-in`. A signed-out user goes through `/login?addin=1` first (password or Microsoft).
  - The dialog hands the pane a 15-minute token, signed with `AUTH_SECRET` and bound to the user, the company and the user's session version. A password change or "sign out everywhere" ends it.
  - The pane keeps the token in memory only. On expiry it signs in again through the dialog.
  - Operators never get a token.
- **Actions:**
  - **Approve & send** uses the same decision engine as the web app. The approval executor sends, never the pane (D4).
  - **Insert into reply** puts the draft into Outlook's reply form and marks the approval "copied". Marsa cannot reliably see the person send it from Outlook, so the "copied" status and the audit entry record the hand-over.
  - **Escalate** gives the approval to a chosen manager or owner, with a note, and tells them through `internalNotify`.
  - **Process now** appears on an email Marsa has not seen yet. It syncs the company's mailboxes, because the mail adapters cannot fetch a single message by id.
- **Framing:** pages under `/addin/` may be shown inside Outlook's frame (`frame-ancestors` for the Outlook hosts). Every other page refuses to be framed.

## Sideload it in Outlook on the web (for a test or a demo)

1. Deploy Marsa on HTTPS. Office add-ins need HTTPS; `http://localhost` does not work in Outlook on the web.
2. Check that `https://<APP_URL>/addin/manifest.xml` opens and shows your domain in every URL.
3. In Outlook on the web, open an email, choose **Apps** (or **…** → **Get add-ins**), then **My add-ins** → **Custom add-ins** → **Add a custom add-in** → **Add from URL…**. Paste the manifest URL. If your tenant only allows files, download the manifest and use **Add from file…**.
4. Open an email that one of the company's connected mailboxes received, and click **Marsa** in the message toolbar.
5. The first time, a window asks you to sign in to Marsa. Sign in as a user of that company.

For the demo company (Kanzara Cargo), only emails stored in the demo database are known. The add-in looks emails up by their Internet message id, and the seeded emails have ids such as `<demo-1673@mail.kanzaracargo.ae>`. A real email in your own mailbox shows "Marsa hasn't processed this email yet", unless that mailbox is connected to the company in Settings › Connections.

## For a company's IT team (central deployment)

In the Microsoft 365 admin center, go to **Settings** → **Integrated apps** → **Upload custom apps**, choose **Office Add-in**, and give the manifest URL. Then assign the add-in to the people who use Marsa. It can take up to a day to appear in everyone's Outlook.

## Tests

- `apps/web/e2e/m12.spec.ts` › "Outlook add-in": the pane with a stand-in for Office.js.
  - It checks Q-1194 as in the mockup, Insert into reply, Escalate, an unknown email with Process now, and the API refusing a missing or forged token.
  - Office.js itself only runs inside Outlook, so the sideload check above is manual.
- `apps/web/lib/addin-token-core.test.ts`: the token (expiry, forgery, malformed).
- `apps/web/app/addin/_lib/manifest.test.ts`: the manifest's URLs and permission.
- `packages/db/src/tenancy.int.test.ts`: the email lookup never crosses companies.
