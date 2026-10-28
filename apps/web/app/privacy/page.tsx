// DRAFT — to be reviewed by a UAE lawyer before the first client contract.
//
// Kept general on purpose: no named providers, regions, retention periods or security measures, so the
// page makes no promise beyond what the client agreement covers.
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
  // The same address as the landing page (SITE_CONTACT_EMAIL, contact@usemarsa.com by default).
  const CONTACT = env().SITE_CONTACT_EMAIL;
  return (
    <LegalPage title="Privacy Policy" lastUpdated={LEGAL_LAST_UPDATED}>
      <p>
        This policy explains how we handle personal data on this website (usemarsa.com) and in the Marsa
        service we provide to businesses.
      </p>

      <h2>Who we are</h2>
      <p>
        Marsa is operated by Altys Enterprise L.L.C‑FZ, Dubai, United Arab Emirates. For any question about
        your data, write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>
      <p>We handle personal data in line with the data protection laws of the United Arab Emirates.</p>

      <h2>Visitors to this website</h2>
      <p>
        When you visit this website, our servers may record basic technical information, such as your IP
        address and the pages you request, to deliver the site and keep it secure. The site uses only the
        cookies it needs to work, not advertising cookies. To see how many people visit and which pages they
        read, we use an analytics service that does not set cookies and does not identify you. If you contact
        us, we use your details to reply to you.
      </p>

      <h2>Client data in the Marsa service</h2>
      <p>
        Our clients are businesses. They decide what data they bring into Marsa, and we process it on their
        behalf to provide the service, under the agreement we sign with each client. That agreement sets out
        how client data is handled, including when the contract ends.
      </p>

      <h2>Service providers</h2>
      <p>
        We use carefully chosen service providers to host and run Marsa, some of which may process data
        outside the United Arab Emirates. They may use the data only to provide their services to us.
      </p>

      <h2>Security</h2>
      <p>We take reasonable technical and organisational measures to protect the data we handle.</p>

      <h2>Your rights</h2>
      <p>
        You may ask to access, correct or delete the personal data we hold about you by writing to{' '}
        <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. If your data is in Marsa because your employer is our
        client, we will pass your request to them, since they decide how it is used.
      </p>

      <h2>Changes</h2>
      <p>We may update this policy from time to time. The date at the top shows the latest version.</p>
    </LegalPage>
  );
}
