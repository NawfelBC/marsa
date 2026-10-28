// DRAFT — to be reviewed by a UAE lawyer before the first client contract.
//
// Terms of use of the website only (B94). The Marsa service is governed by the written agreement signed
// with each client, not by this page.
import type { Metadata } from 'next';
import { env } from '@/lib/server';
import { LEGAL_LAST_UPDATED } from '@/lib/site-pages';
import { LegalPage } from '../_components/legal-page';

export function generateMetadata(): Metadata {
  const e = env();
  return {
    title: { absolute: 'Terms of Use · Marsa' },
    description: 'The terms of use of the usemarsa.com website.',
    alternates: { canonical: new URL('/terms', e.MARKETING_URL ?? e.APP_URL).href },
    robots: { index: true, follow: true },
  };
}

export const dynamic = 'force-dynamic';

export default function TermsPage() {
  // The same address as the landing page (SITE_CONTACT_EMAIL, contact@usemarsa.com by default).
  const CONTACT = env().SITE_CONTACT_EMAIL;
  return (
    <LegalPage title="Terms of Use" lastUpdated={LEGAL_LAST_UPDATED}>
      <p>
        These terms apply to your use of this website, usemarsa.com, operated by Altys Enterprise L.L.C‑FZ,
        Dubai, United Arab Emirates. By using the website you accept them.
      </p>

      <h2>The Marsa service</h2>
      <p>
        The Marsa service is provided only under a separate written agreement signed with each client. That
        agreement, not these terms, governs the service, its data and its fees.
      </p>

      <h2>The content of this website</h2>
      <p>
        This website describes Marsa for information only. We try to keep it accurate, but it is provided
        &quot;as is&quot;, without any warranty, and it is not an offer. Examples and sample figures on the
        website are illustrations, not results we promise.
      </p>

      <h2>Intellectual property</h2>
      <p>
        The website, the Marsa name and logo, and the Marsa software belong to Altys Enterprise L.L.C‑FZ. You
        may not copy or reuse them without our written permission, except to view and share the website as a
        normal visitor would.
      </p>

      <h2>Use of the website</h2>
      <p>
        Do not try to break, overload or gain unauthorised access to the website or the service, or use them
        for anything unlawful.
      </p>

      <h2>Liability</h2>
      <p>
        To the extent the law allows, we are not liable for any loss arising from the use of this website or
        from relying on its content.
      </p>

      <h2>Law</h2>
      <p>
        These terms are governed by the laws of the United Arab Emirates as applied in the Emirate of Dubai,
        and the courts of Dubai have jurisdiction over any dispute about them.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. Our{' '}
        <a href="/privacy">Privacy Policy</a> explains how we handle personal data.
      </p>
    </LegalPage>
  );
}
