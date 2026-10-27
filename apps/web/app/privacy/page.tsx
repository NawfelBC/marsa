// DRAFT — to be reviewed by a UAE lawyer before the first client contract.
//
// Every statement here must be true of the running system (B94). Where it comes from: the region is
// `location` in infra/terraform/variables.tf (uaenorth); the cookies are mr_trace (proxy.ts) and the
// Auth.js session and Microsoft 365 connection cookies (app host only); there is no analytics or
// advertising script; log retention is the Log Analytics workspace's 30 days (infra/terraform/main.tf).
// Change this page when any of those change.
import type { Metadata } from 'next';
import { env } from '@/lib/server';
import { LEGAL_LAST_UPDATED } from '@/lib/site-pages';
import { LegalPage } from '../_components/legal-page';

export function generateMetadata(): Metadata {
  const e = env();
  return {
    title: { absolute: 'Privacy Policy · Marsa' },
    description:
      'How Altys Enterprise L.L.C‑FZ handles personal data on usemarsa.com and in the Marsa service.',
    alternates: { canonical: new URL('/privacy', e.MARKETING_URL ?? e.APP_URL).href },
    robots: { index: true, follow: true },
  };
}

export const dynamic = 'force-dynamic';

export default function PrivacyPage() {
  // The same address as the landing page (SITE_CONTACT_EMAIL, nawfel@usemarsa.com by default).
  const CONTACT = env().SITE_CONTACT_EMAIL;
  return (
    <LegalPage title="Privacy Policy" lastUpdated={LEGAL_LAST_UPDATED}>
      <p>
        This policy explains what personal data we handle, why, and where it is kept. It covers this website
        (usemarsa.com) and the Marsa service we provide to freight forwarding companies.
      </p>

      <h2>Who we are</h2>
      <p>
        Marsa is operated by Altys Enterprise L.L.C‑FZ, Dubai, United Arab Emirates. For any question about
        your data, write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>
      <p>
        We follow the UAE Personal Data Protection Law (Federal Decree-Law No. 45 of 2021) and the other laws
        of the United Arab Emirates that apply to us.
      </p>

      <h2>Visitors to this website</h2>
      <ul>
        <li>
          Our servers keep technical logs (the page requested, the time, error details) to keep the site
          running and secure. Your IP address is used to deliver the page and may appear in these logs. Logs
          are deleted after 30 days.
        </li>
        <li>
          We use no analytics, tracking or advertising cookies, and no third-party scripts. The site sets one
          technical cookie, <code>mr_trace</code>: a random reference, kept for one hour, that lets us find an
          error if you report one.
        </li>
        <li>
          If you email us, we use your message and address only to reply to you. If you contact us on
          WhatsApp, WhatsApp&apos;s own terms apply to that conversation.
        </li>
      </ul>

      <h2>Client data in the Marsa service</h2>
      <p>
        Our clients are companies. They choose which mailboxes, documents and systems Marsa works with, and we
        process that data on their behalf.
      </p>
      <ul>
        <li>We process client data only to provide the service the client asked for.</li>
        <li>
          Marsa prepares work, such as quotes, emails and invoice checks. The client&apos;s staff approve it
          before anything is sent outside the company.
        </li>
        <li>Every action, by a person or by Marsa, is recorded in an audit log the client can read.</li>
        <li>
          At the end of the contract, on the client&apos;s request, we return the client&apos;s data or delete
          it.
        </li>
        <li>
          Signing in to the service sets a session cookie, which is needed to keep you signed in. Connecting
          Microsoft 365 sets a short-lived cookie for that step.
        </li>
      </ul>

      <h2>Where data is stored</h2>
      <p>
        The Marsa service, its database and its files are hosted on Microsoft Azure in the UAE North region,
        in the United Arab Emirates.
      </p>
      <p>
        The AI processing is done by Google, through the Gemini API on a paid plan. Google&apos;s servers may
        be outside the UAE, so the text and documents Marsa sends for processing may leave the UAE for that
        step. Under Google&apos;s paid-plan terms, Google does not use this data to train its models. Google
        may keep it for a limited time to detect abuse, as its terms describe.
      </p>

      <h2>Sub-processors</h2>
      <ul>
        <li>Microsoft Azure: hosting, database and file storage.</li>
        <li>Google: AI processing (Gemini API).</li>
        <li>Spaceship (Spacemail): our domain and our own email.</li>
      </ul>
      <p>We will update this list before we add another sub-processor.</p>

      <h2>Security</h2>
      <ul>
        <li>Data is encrypted in transit (TLS) and at rest.</li>
        <li>The database sits on a private network and cannot be reached from the internet.</li>
        <li>Access is limited by role: each person sees what their role allows.</li>
        <li>Passwords and connection credentials are never stored in plain text.</li>
        <li>An audit log records who did what, and when.</li>
      </ul>

      <h2>Your rights</h2>
      <p>
        You may ask to see the personal data we hold about you, to correct it or to delete it. Write to{' '}
        <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. If your data is in Marsa because your employer is our
        client, we will pass your request to them, since they decide how it is used.
      </p>

      <h2>Changes</h2>
      <p>When this policy changes, we update it here and change the date at the top.</p>
    </LegalPage>
  );
}
