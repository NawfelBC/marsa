import { DATA_LOCATION_STATEMENT } from '@marsa/core/copy';
import { LogoMark } from '@marsa/ui';
import { Menu } from 'lucide-react';
import type { Metadata } from 'next';
import { env } from '@/lib/server';
import { SiteFooter } from './_components/site-footer';

// The landing page (02 §2.18, design/screens/site): static and server-rendered. Copy follows the mockup
// with 02's corrections (data stored in the UAE, DATA_LOCATION_STATEMENT); the hero's approval cards are an
// illustration with sample data, labelled as such. Contacts come from SITE_* settings.

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(env().APP_URL),
    title: { absolute: 'Marsa · AI crew for Gulf freight forwarders' },
    // The one public site (B94): indexable, and canonical on the marketing host.
    alternates: { canonical: `${new URL(env().MARKETING_URL ?? env().APP_URL).origin}/` },
    robots: { index: true, follow: true },
    description:
      'Marsa is the AI back office for Gulf freight forwarders. It reads your emails, documents and invoices, prices quotes from your own rate sheets and flags errors. Your team approves every step.',
    openGraph: {
      title: 'Marsa · AI crew for Gulf freight forwarders',
      description:
        'Send quotes in minutes. Catch costly mistakes before they happen. Data stored in the UAE; nothing leaves without your approval.',
      type: 'website',
      images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Marsa' }],
    },
  };
}

// Rendered per request (no database): the contacts are runtime settings (SITE_*), not build-time ones.
export const dynamic = 'force-dynamic';

const LINKS: Array<[string, string]> = [
  ['#crew', 'The crew'],
  ['#how', 'How it works'],
  ['#packages', 'Packages'],
  ['#trust', 'Security'],
];

export default function HomePage() {
  const e = env();
  const whatsappHref = e.SITE_WHATSAPP_NUMBER
    ? `https://wa.me/${e.SITE_WHATSAPP_NUMBER.replace(/\D/g, '')}?text=${encodeURIComponent(
        'Hello, I would like to book a 20-minute visit to see Marsa.',
      )}`
    : null;
  const contactEmail = e.SITE_CONTACT_EMAIL;
  return (
    <div className="l-page">
      <header className="l-sec l-header">
        <a className="m-brand" href="#top">
          <LogoMark />
          Marsa
        </a>
        <nav aria-label="Main" className="l-nav">
          {LINKS.map(([href, label]) => (
            <a key={href} className="l-navlink" href={href}>
              {label}
            </a>
          ))}
        </nav>
        {/* Not in the mockup: the way in for client teams and operators (on the phone it sits in the menu). */}
        <div className="l-header-actions">
          <a className="m-btn m-btn--ghost l-d" href="/login">
            Sign in
          </a>
          <a className="m-btn m-btn--primary l-header-cta" href="#visit">
            <span className="l-d">Book a 20-minute visit</span>
            <span className="l-m">Book a visit</span>
          </a>
        </div>
        {/* The phone's menu (landing-mobile mockup), without JavaScript. */}
        <details className="l-menu">
          <summary className="mm-ib" aria-label="Menu">
            <Menu size={18} strokeWidth={2} aria-hidden="true" />
          </summary>
          <nav aria-label="Menu" className="m-card">
            {LINKS.map(([href, label]) => (
              <a key={href} className="l-navlink" href={href}>
                {label}
              </a>
            ))}
            <a className="l-navlink" href="/login">
              Sign in
            </a>
          </nav>
        </details>
      </header>
      <main className="l-main" id="main">
        <section
          id="top"
          className="l-sec"
          aria-label="Introduction"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '48px',
            alignItems: 'center',
            paddingTop: '56px',
          }}
        >
          <div
            style={{
              flex: '1.4 1 480px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '24px',
            }}
          >
            <span className="l-eyebrow" style={{ alignSelf: 'flex-start' }}>
              AI operations for Gulf freight forwarders
            </span>
            <h1 className="l-h1">
              <span>Send quotes in minutes.</span>{' '}
              <span className="l-h1-quiet">Catch costly mistakes before they happen.</span>
            </h1>
            <p className="l-lead">
              Marsa is the AI back office for Gulf freight forwarders. It reads your emails, documents and
              invoices, prices quotes from your own rate sheets and flags errors. Your team approves every
              step. We set it up and run it for you.
            </p>
            <div className="l-ctas">
              <a className="m-btn m-btn--primary m-btn--lg" href="#visit">
                Book a 20-minute visit
              </a>
              <a className="m-btn m-btn--secondary m-btn--lg" href="#crew">
                Meet the crew
              </a>
            </div>
            <div
              style={{
                display: 'flex',
                gap: '18px',
                flexWrap: 'wrap',
                fontSize: '13px',
                color: 'var(--muted)',
              }}
            >
              <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#6BD196"
                  strokeWidth="2.4"
                  aria-hidden="true"
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
                Data stored in the UAE
              </span>
              <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#6BD196"
                  strokeWidth="2.4"
                  aria-hidden="true"
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
                Nothing sent without your approval
              </span>
              <span style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#6BD196"
                  strokeWidth="2.4"
                  aria-hidden="true"
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
                Keeps your current systems
              </span>
            </div>
          </div>

          <div
            style={{
              flex: '1 1 460px',
              minWidth: '0',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div className="m-card l-float">
              <div className="m-head">
                <span className="m-h3">Waiting for your decision</span>
                <span className="m-chip m-chip--accent">3</span>
              </div>
              <div className="m-row is-on">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M20 12l-8 8-9-9V3h8l9 9z" />
                    <path d="M7.5 7.5h.01" />
                  </svg>
                </span>
                <div className="m-row-main">
                  <span className="m-meta" style={{ color: 'var(--accent-text)' }}>
                    Pricing Officer · drafted in 41 s
                  </span>
                  <span className="m-title">Air, Dubai → Frankfurt · AED 5,816</span>
                </div>
                <span className="m-btn m-btn--primary m-btn--sm">Approve</span>
              </div>
              <div className="m-row">
                <span className="m-tile m-tile--warn">
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M14 3H6v18h12V7l-4-4z" />
                    <path d="M14 3v4h4M9 13h6M9 17h6" />
                  </svg>
                </span>
                <div className="m-row-main">
                  <span className="m-meta">Documentation Officer</span>
                  <span className="m-title">B/L says 18,400 kg, packing list 18,040 kg</span>
                </div>
              </div>
              <div className="m-row">
                <span className="m-tile m-tile--warn">
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z" />
                    <path d="M9 7h6M9 11h6M9 15h4" />
                  </svg>
                </span>
                <div className="m-row-main">
                  <span className="m-meta">Accounts Payable Officer</span>
                  <span className="m-title">Invoice total AED 2,150 above its lines</span>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
              <div
                className="m-card m-glow"
                style={{
                  flex: '1 1 200px',
                  padding: '18px',
                  borderRadius: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <span style={{ fontSize: '12.5px', color: 'var(--text-2)', fontWeight: '600' }}>
                  Median first reply to a quote request
                </span>
                <span
                  className="m-num"
                  style={{ fontSize: '36px', fontWeight: '700', letterSpacing: '-0.03em' }}
                >
                  14 min
                </span>
                <span style={{ fontSize: '12px', color: 'var(--faint)' }}>illustration · sample data</span>
              </div>
              <div
                className="m-card"
                style={{
                  flex: '1 1 200px',
                  padding: '18px',
                  borderRadius: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <span style={{ fontSize: '12.5px', color: 'var(--muted)', fontWeight: '600' }}>
                  07:30 · WhatsApp to the owner
                </span>
                <span style={{ fontSize: '13.5px', lineHeight: '1.5', color: 'var(--text-2)' }}>
                  Yesterday: 41 shipments moved, 23 quote requests, 6 won. 3 decisions need you today.
                </span>
              </div>
            </div>
          </div>
        </section>

        <section
          className="l-sec"
          aria-label="Works with"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
            alignItems: 'center',
            marginTop: '-60px',
          }}
        >
          <span style={{ fontSize: '13px', color: 'var(--faint)', fontWeight: '600' }}>
            Works inside the tools your team already uses
          </span>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <span className="m-chip m-chip--muted" style={{ padding: '10px 18px', fontSize: '13.5px' }}>
              Outlook
            </span>
            <span className="m-chip m-chip--muted" style={{ padding: '10px 18px', fontSize: '13.5px' }}>
              Gmail
            </span>
            <span className="m-chip m-chip--muted" style={{ padding: '10px 18px', fontSize: '13.5px' }}>
              WhatsApp
            </span>
            <span className="m-chip m-chip--muted" style={{ padding: '10px 18px', fontSize: '13.5px' }}>
              CargoWise
            </span>
            <span className="m-chip m-chip--muted" style={{ padding: '10px 18px', fontSize: '13.5px' }}>
              Logi-Sys
            </span>
            <span className="m-chip m-chip--muted" style={{ padding: '10px 18px', fontSize: '13.5px' }}>
              Zoho Books
            </span>
            <span className="m-chip m-chip--muted" style={{ padding: '10px 18px', fontSize: '13.5px' }}>
              Excel
            </span>
          </div>
        </section>

        <section
          className="l-sec"
          aria-label="The problem"
          style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '760px' }}>
            <span className="l-eyebrow" style={{ alignSelf: 'flex-start' }}>
              The problem
            </span>
            <h2 className="l-h2">Your best people spend their day copying, checking and chasing.</h2>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))',
              gap: '16px',
            }}
          >
            <div className="m-card m-pad" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span className="m-tile m-tile--lg m-tile--accent">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </span>
              <span className="m-h3" style={{ fontSize: '17px' }}>
                Quotes go out hours later
              </span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                Someone reads the email, opens the rate sheet, asks overseas partners, builds the price. The
                fastest forwarder often wins the job.
              </p>
            </div>
            <div className="m-card m-pad" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span className="m-tile m-tile--lg m-tile--accent">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M14 3H6v18h12V7l-4-4z" />
                  <path d="M14 3v4h4M9 13h6M9 17h6" />
                </svg>
              </span>
              <span className="m-h3" style={{ fontSize: '17px' }}>
                Documents are checked by eye
              </span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                One swapped digit between the B/L and the packing list means amendment fees, customs holds and
                storage costs.
              </p>
            </div>
            <div className="m-card m-pad" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span className="m-tile m-tile--lg m-tile--accent">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z" />
                  <path d="M9 7h6M9 11h6M9 15h4" />
                </svg>
              </span>
              <span className="m-h3" style={{ fontSize: '17px' }}>
                Supplier invoices are paid on trust
              </span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                Totals that don’t add up, missing tax numbers, charges never billed to the customer. Nobody
                has time to check every line.
              </p>
            </div>
          </div>
        </section>

        <section
          id="crew"
          className="l-sec"
          aria-label="The crew"
          style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '20px',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '700px' }}>
              <span className="l-eyebrow" style={{ alignSelf: 'flex-start' }}>
                Meet the crew
              </span>
              <h2 className="l-h2">Thirteen AI crew members, each with one clear job.</h2>
              <p className="l-lead">
                Every crew member assists one of your teams. They draft and check; your people decide.
              </p>
            </div>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))',
              gap: '20px',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: '800',
                  color: 'var(--faint)',
                  letterSpacing: '.06em',
                  textTransform: 'uppercase',
                }}
              >
                Operations
              </span>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M3 13l3-8h12l3 8v6H3v-6z" />
                    <path d="M3 13h5l1 3h6l1-3h5" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Operations Coordinator</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Links every email and file to the right shipment
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M14 3H6v18h12V7l-4-4z" />
                    <path d="M14 3v4h4M9 13h6M9 17h6" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Documentation Officer</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Cross-checks B/Ls, invoices and packing lists
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M22 2L11 13" />
                    <path d="M22 2l-7 20-4-9-9-4 20-7z" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Shipment Controller</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Chases missing documents before they cause delays
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z" />
                    <path d="M9 7h6M9 11h6M9 15h4" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Accounts Payable Officer</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Checks supplier invoices and VAT, posts them
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M3 7h18v13H3z" />
                    <path d="M8 7V4h8v3M3 13h18" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Chief of Staff</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Sends the owner a brief every morning
                  </span>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: '800',
                  color: 'var(--faint)',
                  letterSpacing: '.06em',
                  textTransform: 'uppercase',
                }}
              >
                Sales
              </span>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M20 12l-8 8-9-9V3h8l9 9z" />
                    <path d="M7.5 7.5h.01" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Pricing Officer</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Prices quote requests from your own rate sheets
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Procurement Officer</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Gets and compares rates from overseas partners
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Sales Coordinator</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Follows up every quote and quiet customer
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Customer Service Officer</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Answers your customers on WhatsApp, day and night
                  </span>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: '800',
                  color: 'var(--faint)',
                  letterSpacing: '.06em',
                  textTransform: 'uppercase',
                }}
              >
                Finance and more
              </span>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Cost Controller</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Finds costs never billed to customers
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M3 5h18v16H3z" />
                    <path d="M3 10h18M8 3v4M16 3v4" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Credit Controller</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Politely chases overdue customer invoices
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M3 3h18v18H3z" />
                    <path d="M3 9h18M3 15h18M9 3v18" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Tender Analyst</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Prices big Excel tenders in hours, not weeks
                  </span>
                </div>
              </div>
              <div className="l-crew">
                <span className="m-tile m-tile--accent">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3V4z" />
                    <path d="M18 20h2" />
                  </svg>
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14.5px', fontWeight: '700' }}>Knowledge Officer</span>
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
                    Answers your staff’s process questions
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          className="l-sec"
          aria-label="Evidence"
          style={{ display: 'flex', flexWrap: 'wrap', gap: '48px', alignItems: 'center' }}
        >
          <div
            style={{
              flex: '1 1 400px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
            }}
          >
            <span className="l-eyebrow" style={{ alignSelf: 'flex-start' }}>
              Trust, built in
            </span>
            <h2 className="l-h2">Every number shows where it came from.</h2>
            <p className="l-lead">
              The AI reads and writes. Prices come from your rate sheets through your margin rules, never
              invented. Your team sees the source of every field before approving.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="l-li">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FF8F63"
                  strokeWidth="2.2"
                  aria-hidden="true"
                  style={{ flex: 'none' }}
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
                <span>The original email, with the words it used highlighted</span>
              </div>
              <div className="l-li">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FF8F63"
                  strokeWidth="2.2"
                  aria-hidden="true"
                  style={{ flex: 'none' }}
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
                <span>A price breakdown line by line, with rate sheet and validity</span>
              </div>
              <div className="l-li">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FF8F63"
                  strokeWidth="2.2"
                  aria-hidden="true"
                  style={{ flex: 'none' }}
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
                <span>Automatic checks: hazardous cargo, expired rates, margin floor</span>
              </div>
              <div className="l-li">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FF8F63"
                  strokeWidth="2.2"
                  aria-hidden="true"
                  style={{ flex: 'none' }}
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
                <span>Every correction your team makes teaches the crew</span>
              </div>
            </div>
          </div>
          <div
            style={{
              flex: '1 1 460px',
              minWidth: '0',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div
              className="m-card m-pad"
              style={{ display: 'flex', flexDirection: 'column', gap: '10px', borderRadius: '22px' }}
            >
              <span className="m-meta">Original request · 09:38</span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.75', color: 'var(--text)' }}>
                Hi, pls quote air freight <mark>DXB to Frankfurt</mark>, <mark>3 pallets 120x80x100 cm</mark>,
                total <mark>420 kg</mark>, <mark>spare parts</mark>, ready <mark>Thursday</mark>. Thanks
              </p>
            </div>
            <div
              className="m-card m-pad m-glow"
              style={{ display: 'flex', flexDirection: 'column', gap: '12px', borderRadius: '22px' }}
            >
              <div className="m-head">
                <span className="m-h3">Priced draft · 41 seconds later</span>
                <span className="m-chip m-chip--ok">
                  <i></i>4 checks passed
                </span>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '13.5px',
                  color: 'var(--text-2)',
                }}
              >
                <span>Chargeable weight</span>
                <span className="m-num" style={{ color: 'var(--text)', fontWeight: '700' }}>
                  480 kg
                </span>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '13.5px',
                  color: 'var(--text-2)',
                }}
              >
                <span>Option A · direct, 1 day</span>
                <span className="m-num" style={{ color: 'var(--text)', fontWeight: '700' }}>
                  AED 6,692
                </span>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '13.5px',
                  color: 'var(--text-2)',
                }}
              >
                <span>Option B · via Doha, 2 days</span>
                <span className="m-num" style={{ color: 'var(--accent-text)', fontWeight: '800' }}>
                  AED 5,816
                </span>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <span className="m-btn m-btn--primary">Approve &amp; send</span>
                <span className="m-btn m-btn--secondary">Edit</span>
              </div>
            </div>
          </div>
        </section>

        <section
          id="how"
          className="l-sec"
          aria-label="How it works"
          style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '760px' }}>
            <span className="l-eyebrow" style={{ alignSelf: 'flex-start' }}>
              How it works
            </span>
            <h2 className="l-h2">We build it, run it, and keep improving it.</h2>
            <p className="l-lead">
              No software to learn, no system to replace. The first crew member is live within 7 days.
            </p>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))',
              gap: '16px',
            }}
          >
            <div className="l-step">
              <span className="l-stepnum">1</span>
              <span className="m-h3" style={{ fontSize: '17px' }}>
                Free assessment
              </span>
              <span style={{ fontSize: '13px', color: 'var(--accent-text)', fontWeight: '700' }}>
                20 minutes, in your office
              </span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                A live demo on your own emails, and where AI would save you most.
              </p>
            </div>
            <div className="l-step">
              <span className="l-stepnum">2</span>
              <span className="m-h3" style={{ fontSize: '17px' }}>
                First crew member live
              </span>
              <span style={{ fontSize: '13px', color: 'var(--accent-text)', fontWeight: '700' }}>
                Within 7 days
              </span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                We start with the Documentation Officer. Forward your B/Ls, invoices and packing lists to one
                address. No IT approval, no system to connect.
              </p>
            </div>
            <div className="l-step">
              <span className="l-stepnum">3</span>
              <span className="m-h3" style={{ fontSize: '17px' }}>
                Add the rest of the crew
              </span>
              <span style={{ fontSize: '13px', color: 'var(--accent-text)', fontWeight: '700' }}>
                One by one
              </span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                We import your rate sheets and connect your inbox. Each crew member is tested on last month’s
                real requests before it drafts live work. Your team is trained on site.
              </p>
            </div>
            <div className="l-step l-step--on">
              <span className="l-stepnum">4</span>
              <span className="m-h3" style={{ fontSize: '17px' }}>
                Run and improve
              </span>
              <span style={{ fontSize: '13px', color: 'var(--accent-text)', fontWeight: '700' }}>
                Every month
              </span>
              <p style={{ margin: '0', fontSize: '14px', lineHeight: '1.6', color: 'var(--text-2)' }}>
                We watch quality every week, send you a results report every month, and add improvements every
                quarter.
              </p>
            </div>
          </div>
        </section>

        <section
          id="packages"
          className="l-sec"
          aria-label="Packages"
          style={{ display: 'flex', flexDirection: 'column', gap: '36px' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '760px' }}>
            <span className="l-eyebrow" style={{ alignSelf: 'flex-start' }}>
              Packages
            </span>
            <h2 className="l-h2">Start with a pilot. Grow from there.</h2>
          </div>
          <div className="m-card l-pilot">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span style={{ fontSize: '22px', fontWeight: '700' }}>30-day pilot</span>
              <div className="l-price">
                <span className="l-price-month">
                  <b>AED 7,500</b> one time
                </span>
                <span className="l-price-setup">100% counts toward setup if you continue with a package</span>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="l-li">
                <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                <span>
                  One crew member on your real emails and documents, usually the Documentation Officer or the
                  Pricing Officer
                </span>
              </div>
              <div className="l-li">
                <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                <span>
                  Live within 7 days: you forward emails to a Marsa address, no change to your systems
                </span>
              </div>
              <div className="l-li">
                <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                <span>One target agreed on day one; on day 30 we show you the result against it</span>
              </div>
            </div>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))',
              gap: '16px',
              alignItems: 'stretch',
            }}
          >
            <div
              className="m-card"
              style={{
                padding: '28px',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
                borderRadius: '24px',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '22px', fontWeight: '700' }}>Core</span>
                <span style={{ fontSize: '14px', color: 'var(--muted)' }}>
                  Operations, documents and invoices
                </span>
              </div>
              <div className="l-price">
                <span className="l-price-month">
                  <b>AED 6,000</b> / month
                </span>
                <span className="l-price-setup">AED 15,000 one-time setup</span>
              </div>
              <hr className="m-divider" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Operations Coordinator</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Documentation Officer</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Shipment Controller</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Accounts Payable Officer</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Chief of Staff</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Up to 1,500 documents a month</span>
                </div>
              </div>
              <a className="m-btn m-btn--secondary m-btn--lg" href="#visit" style={{ marginTop: 'auto' }}>
                Talk to us
              </a>
            </div>
            <div className="m-card l-pkg l-pkg--on">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '22px', fontWeight: '700' }}>Growth</span>
                  <span className="m-chip m-chip--accent">Recommended</span>
                </div>
                <span style={{ fontSize: '14px', color: 'var(--text-2)' }}>
                  Everything in Core, plus sales and quoting
                </span>
              </div>
              <div className="l-price">
                <span className="l-price-month">
                  <b>AED 12,000</b> / month
                </span>
                <span className="l-price-setup">AED 25,000 one-time setup</span>
              </div>
              <hr className="m-divider" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>All 5 Core crew members</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Pricing Officer</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Procurement Officer</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Sales Coordinator</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Customer Service Officer</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Up to 2,500 documents and 1,000 quote requests a month</span>
                </div>
              </div>
              <a className="m-btn m-btn--primary m-btn--lg" href="#visit" style={{ marginTop: 'auto' }}>
                Book a visit
              </a>
            </div>
            <div
              className="m-card"
              style={{
                padding: '28px',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
                borderRadius: '24px',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '22px', fontWeight: '700' }}>Full</span>
                <span style={{ fontSize: '14px', color: 'var(--muted)' }}>
                  The whole company, including finance
                </span>
              </div>
              <div className="l-price">
                <span className="l-price-month">
                  <b>AED 20,000</b> / month
                </span>
                <span className="l-price-setup">AED 40,000 one-time setup</span>
              </div>
              <hr className="m-divider" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>All 9 Growth crew members</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Cost Controller</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Credit Controller</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Tender Analyst</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Knowledge Officer</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Connection to your system (CargoWise, Logi&#8209;Sys, Zoho Books)</span>
                </div>
                <div className="l-li">
                  <span className="m-dot" style={{ background: 'var(--accent)', marginTop: '7px' }}></span>
                  <span>Up to 5,000 documents and 3,000 quote requests a month</span>
                </div>
              </div>
              <a className="m-btn m-btn--secondary m-btn--lg" href="#visit" style={{ marginTop: 'auto' }}>
                Talk to us
              </a>
            </div>
          </div>
          <p className="l-fine">
            All prices in AED, excluding 5% VAT. 12-month contract, billed monthly in advance; pay the year
            upfront and get 2 months free. Extra volume above the limits is AED 2 per document or quote
            request, or you move up a package.
          </p>
        </section>

        <section
          id="trust"
          className="l-sec"
          aria-label="Security"
          style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '760px' }}>
            <span className="l-eyebrow" style={{ alignSelf: 'flex-start' }}>
              Your data
            </span>
            <h2 className="l-h2">Built for how Gulf businesses handle data.</h2>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
              gap: '16px',
            }}
          >
            <div className="m-card m-pad" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className="m-tile m-tile--ok">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
                </svg>
              </span>
              <span className="m-h3">Stored in the UAE</span>
              <span style={{ fontSize: '13.5px', color: 'var(--muted)' }}>{DATA_LOCATION_STATEMENT}</span>
            </div>
            <div className="m-card m-pad" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className="m-tile m-tile--ok">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" />
                  <path d="M8 12l3 3 5-6" />
                </svg>
              </span>
              <span className="m-h3">You approve everything</span>
              <span style={{ fontSize: '13.5px', color: 'var(--muted)' }}>
                Nothing reaches a customer, carrier or your accounts without a person’s OK.
              </span>
            </div>
            <div className="m-card m-pad" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className="m-tile m-tile--ok">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M4 6h16M4 12h16M4 18h10" />
                </svg>
              </span>
              <span className="m-h3">Every action logged</span>
              <span style={{ fontSize: '13.5px', color: 'var(--muted)' }}>
                Who or what did each step, when, and from which document.
              </span>
            </div>
            <div className="m-card m-pad" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className="m-tile m-tile--ok">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              </span>
              <span className="m-h3">Never used for training</span>
              <span style={{ fontSize: '13.5px', color: 'var(--muted)' }}>
                Your data is not used to train AI models, and leaves with you if you go.
              </span>
            </div>
          </div>
        </section>

        <section
          className="l-sec"
          aria-label="Questions"
          style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}
        >
          <h2 className="l-h2">Questions owners ask us</h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
              gap: '14px',
            }}
          >
            <div className="l-faq">
              <span className="m-h3" style={{ fontSize: '15.5px' }}>
                Do we have to change our system?
              </span>
              <span style={{ fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                No. Marsa works on top of CargoWise, Logi-Sys, Zoho Books or Excel, and inside Outlook and
                WhatsApp.
              </span>
            </div>
            <div className="l-faq">
              <span className="m-h3" style={{ fontSize: '15.5px' }}>
                What if the AI makes a mistake?
              </span>
              <span style={{ fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                Your team approves every draft and sees its sources. Prices are calculated from your rates,
                never made up.
              </span>
            </div>
            <div className="l-faq">
              <span className="m-h3" style={{ fontSize: '15.5px' }}>
                How fast will we see results?
              </span>
              <span style={{ fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                The first crew member goes live within 7 days, and you get a results report every month.
              </span>
            </div>
            <div className="l-faq">
              <span className="m-h3" style={{ fontSize: '15.5px' }}>
                Does it understand Arabic?
              </span>
              <span style={{ fontSize: '14px', lineHeight: '1.6', color: 'var(--muted)' }}>
                Yes. The crew reads and writes Arabic emails and documents. The screens are in English.
              </span>
            </div>
          </div>
        </section>

        <section id="visit" className="l-sec" aria-label="Book a visit">
          <div className="m-card l-cta">
            <div style={{ flex: '1 1 460px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <h2 className="l-h2">See your own emails turned into quotes, in 20 minutes.</h2>
              <p className="l-lead" style={{ color: 'var(--text-2)' }}>
                We come to your office in Dubai, run a live demo on your real requests, and show you where
                your crew would save the most.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: '0 1 300px' }}>
              {whatsappHref ? (
                <a
                  className="m-btn m-btn--primary m-btn--lg"
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ width: '100%' }}
                >
                  Book a visit on WhatsApp
                </a>
              ) : null}
              <a
                className="m-btn m-btn--secondary m-btn--lg"
                href={`mailto:${contactEmail}?subject=${encodeURIComponent('A 20-minute visit')}`}
                style={{ width: '100%' }}
              >
                {contactEmail}
              </a>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
