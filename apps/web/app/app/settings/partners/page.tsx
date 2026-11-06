import { coverLabel, partnerFromTags, SERVICE_LABELS, SUPPLIER_TYPE_LABEL } from '@marsa/core/partners';
import { canEditSettings } from '@marsa/core/roles';
import { rateRequestsRepo, tenantsRepo } from '@marsa/db';
import { Badge, Button, DataTable, MobileList, MobileListItem, Notice } from '@marsa/ui';
import { Info } from 'lucide-react';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
import { PartnerForm, PartnerImport, ProcurementSettingsForm } from './forms';

export const metadata: Metadata = { title: 'Partners' };

// Settings › Partners (B232, no mockup: built from Local charges with the kit's table and phone rows): the
// overseas agents the Procurement Officer asks for rates when no rate sheet or remembered price covers a
// lane (02 §3.7 step 1). A partner covers its own country, the countries and regions listed, and does
// the services ticked (none: anything).

const MODE_WORDS = { off: 'off', draft_only: 'in draft-only mode', normal: 'on' } as const;

export default async function PartnersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const { user, scope } = await requireAppUser('/app/settings/partners');
  const [partners, rules, mode, stats] = await Promise.all([
    rateRequestsRepo.partnerCandidates(scope),
    tenantsRepo.getRules(scope),
    tenantsRepo.crewMode(scope, 'procurement_officer'),
    rateRequestsRepo.supplierCandidates(scope),
  ]);
  const canEdit = canEditSettings(user, 'sales');
  const actingAs = user.operator ? user.name : null;
  const rows = partners.map((p) => {
    const own = partnerFromTags(p.tags);
    return {
      ...p,
      ...own,
      countryName: p.country ? coverLabel(p.country) : '-',
      // "India" the region beside India the country says the same thing twice.
      coversText:
        own.covers
          .map(coverLabel)
          .filter((c) => c !== (p.country ? coverLabel(p.country) : null))
          .join(', ') || null,
      servicesText:
        own.type === 'agent'
          ? own.services.map((s) => SERVICE_LABELS[s]).join(', ') || 'General agent'
          : SUPPLIER_TYPE_LABEL[own.type ?? 'agent'],
      // The same figure as the supplier scorecard: answers (a price or a "no") of requests sent.
      replied: (() => {
        const st = stats.find((x) => x.id === p.id);
        return !st || st.asked === 0
          ? 'Not asked yet'
          : `${Math.round((st.answered / st.asked) * 100)}% replied`;
      })(),
    };
  });
  const editing = sp.partner ? rows.find((p) => p.id === sp.partner) : undefined;
  const adding = sp.partner === 'new';
  const perRequest = rules.procurement.partnersPerRequest;
  return (
    <SettingsFrame section="partners">
      <SettingsSection
        id="partner-form"
        title="Your suppliers"
        meta={`The shipping lines, NVOCCs, agents and truckers the Procurement Officer asks for rates when no rate sheet or remembered price fits, or the cargo is special. Each request goes to up to ${perRequest}, ranked by the lanes they quoted before, their prices and how fast they answer. Carriers that sent you prices by email are asked too.`}
        action={
          canEdit && !adding && !editing ? (
            <Button href="/app/settings/partners?partner=new#partner-form" size="sm">
              Add a partner
            </Button>
          ) : null
        }
      >
        {mode !== 'normal' ? (
          <Notice
            tone="info"
            icon={<Info size={15} strokeWidth={1.8} aria-hidden />}
            title={`The Procurement Officer is ${MODE_WORDS[mode ?? 'off']}`}
          >
            Quotes without a rate go to a person instead of to these partners until your operator switches it
            on.
          </Notice>
        ) : null}
        {canEdit && (adding || editing) ? (
          <PartnerForm
            key={editing?.id ?? 'new'}
            actingAs={actingAs}
            partner={
              editing
                ? {
                    id: editing.id,
                    name: editing.name,
                    country: editing.country ?? '',
                    covers: editing.covers.map(coverLabel).join(', '),
                    services: editing.services,
                    emails: editing.emails.join(', '),
                    preferred: editing.preferred,
                    language: editing.preferredLanguage,
                    type: editing.type ?? 'agent',
                  }
                : {
                    id: null,
                    name: '',
                    country: '',
                    covers: '',
                    services: [],
                    emails: '',
                    preferred: false,
                    language: 'en',
                    type: 'agent',
                  }
            }
          />
        ) : null}
        {rows.length === 0 ? (
          <p className="meta">
            No partners yet. Add your overseas agents, or import the list you keep in a spreadsheet.
          </p>
        ) : null}
      </SettingsSection>
      <SettingsSection
        title="How suppliers are asked"
        meta="One email per supplier, approved by a person in Approvals, followed up on your working days and hours."
      >
        <ProcurementSettingsForm
          canEdit={canEdit}
          actingAs={actingAs}
          values={{
            partnersPerRequest: rules.procurement.partnersPerRequest,
            responseDeadlineBusinessHours: rules.procurement.responseDeadlineBusinessHours,
            followUpAfterBusinessHours: rules.procurement.followUpAfterBusinessHours,
            minResponsesToProceed: rules.procurement.minResponsesToProceed,
            surchargeClause: rules.procurement.surchargeClause,
          }}
        />
      </SettingsSection>
      {rows.length > 0 ? (
        <SettingsSection
          title="On the list"
          meta={`${rows.length} partner${rows.length === 1 ? '' : 's'}, in name order`}
        >
          <div className="only-desktop">
            <div className="panel">
              <DataTable
                caption="Partners"
                density="compact"
                rows={rows}
                rowKey={(p) => p.id}
                columns={[
                  {
                    key: 'name',
                    header: 'Partner',
                    strong: true,
                    width: '30%',
                    render: (p) => (
                      <span className="set-code">
                        <span>
                          {p.name} {p.preferred ? <Badge tone="ok">Preferred</Badge> : null}
                        </span>
                        <span className="meta">{p.emails[0] ?? '-'}</span>
                      </span>
                    ),
                  },
                  {
                    key: 'covers',
                    header: 'Covers',
                    wrap: true,
                    render: (p) => (
                      <span className="set-code">
                        <span>{p.countryName}</span>
                        {p.coversText ? <span className="meta">also {p.coversText}</span> : null}
                      </span>
                    ),
                  },
                  { key: 'services', header: 'Type and services', wrap: true, render: (p) => p.servicesText },
                  { key: 'replied', header: 'Replies', muted: true, render: (p) => p.replied },
                  ...(canEdit
                    ? [
                        {
                          key: 'act',
                          header: <span className="sr-only">Actions</span>,
                          render: (p: (typeof rows)[number]) => (
                            <span className="cluster" style={{ gap: 12 }}>
                              <a className="lnk" href={`/app/settings/partners?partner=${p.id}#partner-form`}>
                                Edit<span className="sr-only"> {p.name}</span>
                              </a>
                              <a className="lnk" href={`/app/suppliers/${p.id}`}>
                                Contacts<span className="sr-only"> of {p.name}</span>
                              </a>
                            </span>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </div>
          <div className="only-mobile">
            <MobileList>
              {rows.map((p) => (
                <MobileListItem
                  key={p.id}
                  title={p.preferred ? `${p.name} · Preferred` : p.name}
                  meta={[p.countryName, p.coversText, p.servicesText].filter(Boolean).join(' · ')}
                  {...(canEdit
                    ? {
                        href: `/app/settings/partners?partner=${p.id}#partner-form`,
                        aside: <span className="lnk">Edit</span>,
                      }
                    : {})}
                />
              ))}
            </MobileList>
          </div>
        </SettingsSection>
      ) : null}
      {canEdit ? (
        <SettingsSection
          title="Import a list"
          meta="From the spreadsheet you keep: a partner already here (same name) is updated, a new one added."
        >
          <PartnerImport actingAs={actingAs} />
        </SettingsSection>
      ) : null}
    </SettingsFrame>
  );
}
