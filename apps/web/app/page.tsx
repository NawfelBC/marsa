import { Check, MessageCircle } from 'lucide-react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { env } from '@/lib/server';
import { structuredDataFor, structuredDataScript } from '@/lib/site-pages';
import { requestTheme } from '@/lib/theme';
import { HeroGlobe } from './_components/hero-globe';
import { InsideClips, type Clip } from './_components/inside-clips';
import { SiteFooter } from './_components/site-footer';
import { SiteHeader } from './_components/site-header';

// The landing page (design/screens/Landing, 02 §2.18): static and server-rendered. The hero's approval
// cards are an illustration with sample data, labelled as such. Contacts come from SITE_* settings.

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(env().APP_URL),
    title: { absolute: 'Marsa · AI crew for Gulf freight forwarders' },
    // The one public site (B94): indexable, and canonical on the marketing host.
    alternates: { canonical: `${new URL(env().MARKETING_URL ?? env().APP_URL).origin}/` },
    robots: { index: true, follow: true },
    description:
      'Marsa asks your suppliers for rates, compares their replies all-in and drafts the quote from your margin rules. It also watches carrier advisories and checks documents and invoices. Your team approves every step.',
    openGraph: {
      title: 'Marsa · AI crew for Gulf freight forwarders',
      description:
        'Your freight desk’s daily work, prepared for your approval: supplier rates, quotes, carrier advisories, documents and invoices. Data stored in the UAE.',
      type: 'website',
      images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Marsa' }],
    },
  };
}

// Rendered per request (no database): the contacts are runtime settings (SITE_*), not build-time ones.
export const dynamic = 'force-dynamic';

// Recorded on the seeded demo by e2e/site-clips.spec.ts, one per theme, so they match the product.
const CLIPS: Clip[] = [
  {
    name: 'clip-quote',
    title: 'Quotes',
    caption: 'Drafted from the customer’s email and your rate sheet. Approved in one click.',
    label:
      'A quote request turned into a priced draft: the team opens the quote the Pricing Officer drafted, checks the highlighted email and the price breakdown, and approves it.',
  },
  {
    name: 'clip-check',
    title: 'Document checks',
    caption: 'A typo on the B/L caught before sailing, with the correction email written.',
    label:
      'A document check: the draft bill of lading shows 18,400 kg against 18,040 kg on the packing list and invoice, and the team sends the drafted correction request to the carrier.',
  },
  {
    name: 'clip-invoice',
    title: 'Supplier invoices',
    caption: 'An overcharge flagged before payment, and the supplier asked to fix it.',
    label:
      'A supplier invoice whose total is AED 2,150 more than its lines: the team asks the supplier to correct it instead of paying.',
  },
];

const CREW: Array<{ team: string; pkg: string; roles: Array<[string, string]> }> = [
  {
    team: 'Operations',
    pkg: 'Core',
    roles: [
      ['Operations Coordinator', 'Links every email and file to the right shipment'],
      ['Documentation Officer', 'Cross-checks B/Ls, invoices and packing lists'],
      ['Shipment Controller', 'Chases missing documents and watches carrier advisories'],
      ['Accounts Payable Officer', 'Checks supplier invoices and VAT, posts them'],
      ['Chief of Staff', 'Sends the owner a brief every morning'],
    ],
  },
  {
    team: 'Sales',
    pkg: 'Growth',
    roles: [
      ['Pricing Officer', 'Prices quote requests from your own rate sheets'],
      ['Procurement Officer', 'Asks your suppliers for rates and compares their replies all-in'],
      ['Sales Coordinator', 'Follows up every quote and quiet customer'],
      ['Customer Service Officer', 'Answers your customers on WhatsApp, day and night'],
    ],
  },
  {
    team: 'Finance and more',
    pkg: 'Full',
    roles: [
      ['Cost Controller', 'Finds costs never billed to customers'],
      ['Credit Controller', 'Politely chases overdue customer invoices'],
      ['Tender Analyst', 'Prices big Excel tenders lane by lane from your rates'],
      ['Knowledge Officer', 'Answers your staff’s process questions'],
    ],
  },
];

const STEPS: Array<[string, string, string]> = [
  [
    '01 · 20 minutes, in your office',
    'Free assessment',
    'A live demo on your own emails, and where AI would save you most.',
  ],
  [
    '02 · Within 7 days',
    'First crew member live',
    'We start with the Documentation Officer. Forward your B/Ls, invoices and packing lists to one address. No IT approval, no system to connect.',
  ],
  [
    '03 · One by one',
    'Add the rest of the crew',
    'We import your rate sheets and connect your inbox. Each crew member is tested on last month’s real requests before it drafts live work.',
  ],
  [
    '04 · Every month',
    'Run and improve',
    'We watch quality every week, send you a results report every month, and add improvements every quarter.',
  ],
];

const PACKAGES: Array<{ name: string; sub: string; items: string[]; featured?: boolean }> = [
  {
    name: 'Core',
    sub: 'Operations, documents and invoices',
    items: CREW[0]?.roles.map(([role]) => role) ?? [],
  },
  {
    name: 'Growth',
    sub: 'Everything in Core, plus sales',
    items: ['All 5 Core crew members', ...(CREW[1]?.roles.map(([role]) => role) ?? [])],
    featured: true,
  },
  {
    name: 'Full',
    sub: 'The whole crew, including finance',
    items: [
      'All 9 Growth crew members',
      'Cost Controller',
      'Credit Controller',
      'Tender Analyst',
      'Knowledge Officer and system connection',
    ],
  },
];

// What Marsa does, in the order owners ask about it (M17): rates first, then the quote, then carrier
// changes, then the checks. Each line is something the crew does today.
const WORK: Array<{ title: string; text: string; points: string[] }> = [
  {
    title: 'Rate procurement',
    text: 'No valid rate, or cargo that is dangerous, out of gauge or reefer: the Procurement Officer picks the right suppliers for each leg and drafts one email each, with every cargo fact.',
    points: [
      'You approve the batch before anything goes out',
      'Replies by email, PDF, Excel or a WhatsApp message you paste',
      'Compared all-in, with missing charges and short validity flagged',
    ],
  },
  {
    title: 'Quote drafting',
    text: 'The Pricing Officer prices from your rate sheets or the best supplier offer, through your margin rules, and drafts the reply to your customer.',
    points: ['Every number from your rates, never made up', 'Quote validity never past the supplier’s'],
  },
  {
    title: 'Disruption Watch',
    text: 'A carrier’s advisory, a new surcharge or a port switch, is read when it arrives or when you paste it.',
    points: [
      'Which open quotes, shipments and supplier offers it touches',
      'A notice to each customer and a revised quote, drafted for you',
    ],
  },
  {
    title: 'Document and invoice checks',
    text: 'B/Ls, invoices and packing lists are cross-checked field by field, and supplier invoices line by line before you pay.',
    points: ['The correction email drafted', 'Overcharges flagged before payment'],
  },
];

const FAQ: Array<[string, string]> = [
  [
    'Do we have to change our system?',
    'No. Marsa works alongside what you use today, whether that’s Zoho Books, Excel or your TMS. They stay as they are.',
  ],
  [
    'Does it email our suppliers by itself?',
    'Only after your team approves the batch. Each supplier gets one email from your own mailbox, and a follow-up after four working hours if they have not replied.',
  ],
  [
    'What if the AI makes a mistake?',
    'Your team approves every draft and sees its sources. Prices are calculated from your rates, never made up.',
  ],
  [
    'How fast will we see results?',
    'The first crew member goes live within 7 days, and you get a results report every month.',
  ],
  [
    'Does it understand Arabic?',
    'Yes. The crew reads Arabic emails and documents. Arabic replies to customers are available on request. The screens are in English.',
  ],
];

function Tick({ children }: { children: ReactNode }) {
  return (
    <li className="site-ck">
      <Check size={15} strokeWidth={2.4} aria-hidden />
      {children}
    </li>
  );
}

function SectionHead({
  id,
  eyebrow,
  title,
  note,
}: {
  id: string;
  eyebrow: string;
  title: string;
  note?: string;
}) {
  return (
    <div className={note ? 'site-sec-head site-sec-head--note' : 'site-sec-head'}>
      <div className="site-sec-title">
        <span className="site-eyebrow">{eyebrow}</span>
        <h2 id={id} className="site-h2">
          {title}
        </h2>
      </div>
      {note ? <p className="site-sec-note">{note}</p> : null}
    </div>
  );
}

export default async function HomePage() {
  const e = env();
  const theme = await requestTheme();
  const whatsappHref = e.SITE_WHATSAPP_NUMBER
    ? `https://wa.me/${e.SITE_WHATSAPP_NUMBER.replace(/\D/g, '')}?text=${encodeURIComponent(
        'Hello, I would like to book a 20-minute visit to see Marsa.',
      )}`
    : null;
  const contactEmail = e.SITE_CONTACT_EMAIL;
  const mailHref = `mailto:${contactEmail}?subject=${encodeURIComponent('A 20-minute visit')}`;
  const structuredData = structuredDataFor(new URL(e.MARKETING_URL ?? e.APP_URL).origin);
  return (
    <div className="site">
      <script
        type="application/ld+json"
        nonce={(await headers()).get('x-nonce') ?? undefined}
        dangerouslySetInnerHTML={{ __html: structuredDataScript(structuredData) }}
      />
      <SiteHeader onLanding />
      <main id="main">
        <div className="site-hero">
          <div className="site-hero-glow" aria-hidden="true" />
          <svg
            className="site-waves"
            viewBox="0 0 1440 150"
            preserveAspectRatio="none"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M0 40 C 180 10, 360 70, 540 40 S 900 10, 1080 40 S 1300 70, 1440 40"
              className="site-wave"
            />
            <path
              d="M0 70 C 200 42, 380 98, 580 70 S 940 42, 1120 70 S 1320 98, 1440 70"
              className="site-wave"
            />
            <path
              d="M0 100 C 220 74, 400 126, 620 100 S 980 74, 1160 100 S 1340 126, 1440 100"
              className="site-wave site-wave--accent"
            />
            <path
              d="M0 128 C 240 106, 420 150, 660 128 S 1020 106, 1200 128 S 1360 150, 1440 128"
              className="site-wave"
            />
          </svg>

          <section id="top" className="site-wrap site-hero-row" aria-labelledby="hero-h">
            <div className="site-hero-copy">
              <span className="site-eyebrow">AI operations for Gulf freight forwarders</span>
              <h1 id="hero-h" className="site-h1">
                Your freight desk’s daily work, prepared for your approval.
              </h1>
              <p className="site-lead">
                Marsa emails your carriers, NVOCCs and agents for a price, reads what they send back, compares
                the offers all-in and drafts the quote with your margin. It also watches carrier advisories
                and checks your documents and invoices. Your team approves every step. We set it up and run it
                for you.
              </p>
              <div className="site-ctas">
                <a className="btn btn-primary" href="#visit">
                  Book a 20-minute visit
                </a>
                <a className="btn btn-secondary" href="#crew">
                  Meet the crew
                </a>
              </div>
              <ul className="site-trust">
                {[
                  'Data stored in the UAE',
                  'Nothing sent without your approval',
                  'Keeps your current systems',
                ].map((t) => (
                  <li key={t}>
                    <Check size={14} strokeWidth={2.2} aria-hidden />
                    {t}
                  </li>
                ))}
              </ul>
            </div>

            <figure className="site-hero-art" aria-label="Illustration with sample data">
              <HeroGlobe />
              <div className="site-panel site-glass site-approvals">
                <div className="site-approvals-head">
                  <span>Waiting for your decision</span>
                  <span className="site-count">3</span>
                </div>
                <div className="site-prow">
                  <span className="site-dot" aria-hidden="true" />
                  <div className="site-prow-main">
                    <span>Procurement Officer · 5 of 6 suppliers replied</span>
                    <b>
                      Sea, Jebel Ali → Rotterdam · <span className="num">AED 20,688</span> all-in
                    </b>
                  </div>
                  <span className="btn btn-primary site-fake-btn" aria-hidden="true">
                    Approve
                  </span>
                </div>
                <div className="site-prow">
                  <span className="site-dot" aria-hidden="true" />
                  <div className="site-prow-main">
                    <span>Shipment Controller · carrier advisory</span>
                    <b>New surcharge: 2 open quotes, 3 shipments affected</b>
                  </div>
                </div>
                <div className="site-prow">
                  <span className="site-dot" aria-hidden="true" />
                  <div className="site-prow-main">
                    <span>Documentation Officer</span>
                    <b>
                      B/L says <span className="num">18,400 kg</span>, packing list{' '}
                      <span className="num">18,040 kg</span>
                    </b>
                  </div>
                </div>
                <div className="site-approvals-foot">
                  <span>Your team decides</span>
                  <span>Sample data</span>
                </div>
              </div>
              <div className="site-panel site-glass site-float">
                <span className="site-float-meta">
                  <MessageCircle size={14} strokeWidth={1.8} aria-hidden />
                  07:30 · WhatsApp to the owner
                </span>
                <span className="site-float-text">
                  Yesterday: <span className="num">41</span> shipments moved, <span className="num">23</span>{' '}
                  quote requests, <span className="num">6</span> won. 3 decisions need you today.
                </span>
              </div>
            </figure>
          </section>

          <section className="site-wrap site-tools-row" aria-label="Tools">
            <p className="site-tools">
              <span>Works alongside your tools. They stay as they are</span>
              <b>Zoho Books</b>
              <b>Excel</b>
              <b>Your TMS</b>
            </p>
          </section>
        </div>

        <section className="site-wrap site-problem" aria-labelledby="problem-h">
          <SectionHead
            id="problem-h"
            eyebrow="The problem"
            title="Your best people spend their day copying, checking and chasing."
          />
          <div className="site-grid3">
            <div className="site-cell">
              <h3>Rates take hours to collect</h3>
              <p>
                Someone emails five suppliers, waits, chases the silent ones and copies every reply into a
                sheet. The fastest forwarder often wins the job.
              </p>
            </div>
            <div className="site-cell">
              <h3>Carrier changes slip through</h3>
              <p>
                A new emergency surcharge or a port switch lands in one inbox. The quotes and shipments it
                touches are found later, when the invoice arrives.
              </p>
            </div>
            <div className="site-cell">
              <h3>Documents and invoices are checked by eye</h3>
              <p>
                One swapped digit between the B/L and the packing list, or an invoice total that doesn’t add
                up, means fees, holds and money paid twice.
              </p>
            </div>
          </div>
        </section>

        <section id="work" className="site-wrap site-sec" aria-labelledby="work-h">
          <SectionHead
            id="work-h"
            eyebrow="What it does"
            title="From the rate request to the quote, and everything that changes after."
          />
          <div className="site-grid4">
            {WORK.map((w) => (
              <div key={w.title} className="site-cell">
                <h3>{w.title}</h3>
                <p>{w.text}</p>
                <ul className="site-cks">
                  {w.points.map((point) => (
                    <Tick key={point}>{point}</Tick>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section id="crew" className="site-wrap site-sec" aria-labelledby="crew-h">
          <SectionHead
            id="crew-h"
            eyebrow="Meet the crew"
            title="Thirteen AI crew members, each with one clear job."
            note="Every crew member assists one of your teams. They draft and check; your people decide."
          />
          <div className="site-crew">
            {CREW.map((group) => (
              <div key={group.team}>
                <div className="site-crew-head">
                  <h3>{group.team}</h3>
                  <span className="site-tag">{group.pkg}</span>
                </div>
                <ul className="site-roles">
                  {group.roles.map(([role, job]) => (
                    <li key={role} className="site-role">
                      <b>{role}</b>
                      <span>{job}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <div className="site-evidence">
          <div className="site-evidence-glow" aria-hidden="true" />
          <section className="site-wrap site-evidence-row" aria-labelledby="trust-h">
            <div className="site-evidence-copy">
              <span className="site-eyebrow">Trust, built in</span>
              <h2 id="trust-h" className="site-h2">
                Every number shows where it came from.
              </h2>
              <p className="site-lead site-lead--17">
                The AI reads and writes. Prices come from your rate sheets through your margin rules, never
                invented. Your team sees the source of every field before approving.
              </p>
              <ul className="site-cks">
                <Tick>The original email, with the words it used highlighted</Tick>
                <Tick>A price breakdown line by line, with rate sheet and validity</Tick>
                <Tick>Every supplier offer linked to the supplier’s own words</Tick>
                <Tick>Automatic checks: hazardous cargo, expired rates, margin floor</Tick>
                <Tick>Every correction your team makes teaches the crew</Tick>
              </ul>
            </div>
            <figure className="site-evidence-art" aria-label="Illustration with sample data">
              <div className="site-panel site-email">
                <span>Original request · 09:38</span>
                <p>
                  Hi, pls quote air freight <mark>DXB to Frankfurt</mark>, <mark>3 pallets</mark>{' '}
                  <mark>120x80x100 cm</mark>, total <mark>420 kg</mark>, <mark>spare parts</mark>, ready{' '}
                  <mark>Thursday</mark>. Thanks
                </p>
              </div>
              <div className="site-panel site-draft">
                <div className="site-draft-head">
                  <span>Priced draft · 41 seconds later</span>
                  <span className="site-tag site-tag--ok">4 checks passed</span>
                </div>
                <dl className="site-draft-lines">
                  <div>
                    <dt>Chargeable weight</dt>
                    <dd className="num">480 kg</dd>
                  </div>
                  <div>
                    <dt>Option A · direct, 1 day</dt>
                    <dd className="num">AED 6,692</dd>
                  </div>
                  <div>
                    <dt>Option B · via Doha, 2 days</dt>
                    <dd className="num">AED 5,816</dd>
                  </div>
                </dl>
                <div className="site-draft-actions" aria-hidden="true">
                  <span className="btn btn-primary">Approve and send</span>
                  <span className="btn btn-secondary">Edit</span>
                </div>
              </div>
            </figure>
          </section>
        </div>

        <section id="how" className="site-wrap site-sec" aria-labelledby="how-h">
          <SectionHead
            id="how-h"
            eyebrow="How it works"
            title="We build it, run it, and keep improving it."
            note="No software to learn, no system to replace. The first crew member is live within 7 days."
          />
          <ol className="site-steps">
            {STEPS.map(([when, title, text]) => (
              <li key={title}>
                <span className="num">{when}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <div className="site-band">
          <section id="inside" className="site-wrap" aria-labelledby="inside-h">
            <SectionHead id="inside-h" eyebrow="Inside Marsa" title="What your team sees every day." />
            <InsideClips clips={CLIPS} theme={theme} />
          </section>
        </div>

        <section id="packages" className="site-wrap site-sec" aria-labelledby="pk-h">
          <SectionHead id="pk-h" eyebrow="Packages" title="Start with operations. Grow from there." />
          <div className="site-packages">
            {PACKAGES.map((p) => (
              <div
                key={p.name}
                className={p.featured ? 'site-panel site-package is-featured' : 'site-panel site-package'}
              >
                <div className="site-package-head">
                  <div className="site-package-name">
                    <h3>{p.name}</h3>
                    {p.featured ? <span className="site-tag site-tag--accent">Recommended</span> : null}
                  </div>
                  <span>{p.sub}</span>
                </div>
                <ul className="site-cks site-package-list">
                  {p.items.map((item) => (
                    <Tick key={item}>{item}</Tick>
                  ))}
                </ul>
                <a className={p.featured ? 'btn btn-primary' : 'btn btn-secondary'} href="#visit">
                  {p.featured ? 'Book a visit' : 'Talk to us'}
                </a>
              </div>
            ))}
          </div>
        </section>

        <section id="security" className="site-wrap site-sec" aria-labelledby="sec-h">
          <SectionHead id="sec-h" eyebrow="Your data" title="Built for how Gulf businesses handle data." />
          <div className="site-grid4">
            <div className="site-cell">
              <h3>Stored in the UAE</h3>
              <p>Your emails and documents stay in a UAE cloud region.</p>
            </div>
            <div className="site-cell">
              <h3>You approve everything</h3>
              <p>Nothing reaches a customer, carrier or your accounts without a person’s OK.</p>
            </div>
            <div className="site-cell">
              <h3>Every action logged</h3>
              <p>Who or what did each step, when, and from which document.</p>
            </div>
            <div className="site-cell">
              <h3>Not used for AI training</h3>
              <p>Your data is not used to train AI models, and leaves with you if you go.</p>
            </div>
          </div>
        </section>

        <section className="site-wrap site-sec site-faq-row" aria-labelledby="faq-h">
          <div className="site-sec-title site-faq-title">
            <span className="site-eyebrow">Questions</span>
            <h2 id="faq-h" className="site-h2 site-h2--32">
              Questions owners ask us
            </h2>
          </div>
          <div className="site-faqs">
            {FAQ.map(([q, a], i) => (
              <details key={q} className="site-faq" open={i === 0}>
                <summary>
                  {q}
                  <span className="site-pm" aria-hidden="true" />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="visit" className="site-wrap site-visit" aria-labelledby="visit-h">
          <div className="site-cta">
            <div className="site-cta-glow" aria-hidden="true" />
            <div className="site-cta-copy">
              <h2 id="visit-h">See your own rate requests answered and quoted, in a 20-minute visit.</h2>
              <p>
                We come to your office in Dubai, run a live demo on your real requests, and show you where
                your crew would save the most.
              </p>
            </div>
            <div className="site-cta-actions">
              {whatsappHref ? (
                <a className="btn site-cta-btn" href={whatsappHref} target="_blank" rel="noopener noreferrer">
                  Book a 20-minute visit<span className="sr-only"> on WhatsApp</span>
                </a>
              ) : (
                <a className="btn site-cta-btn" href={mailHref}>
                  Book a 20-minute visit<span className="sr-only"> by email</span>
                </a>
              )}
              <a className="site-cta-mail" href={mailHref}>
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
