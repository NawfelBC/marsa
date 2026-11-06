import { isRoleInPackage } from '@marsa/core/crew';
import { MODES, type Mode } from '@marsa/core/enums';
import {
  CARGO_TYPE_LABEL,
  CARGO_TYPES,
  CONTACT_MODE_LABEL,
  EMPTY_COVERAGE,
  LEG_LABEL,
  laneTagLabel,
  laneTagsText,
  laneTagText,
  planLegs,
  routeSupplier,
  SERVICE_LEG_LABEL,
  SERVICE_LEGS,
  SUPPLIER_TYPE_LABEL,
  type CargoType,
  type ContactCoverage,
  type ContactRouting,
  type LegKey,
  type ServiceLeg,
} from '@marsa/core/freight';
import { resolveLocation } from '@marsa/core/locations';
import { locodeName } from '@marsa/core/locodes';
import { formatDuration } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { coverLabel } from '@marsa/core/partners';
import { canEditSettings } from '@marsa/core/roles';
import { supplierContactsRepo, tenantsRepo, type SupplierContactRow } from '@marsa/db';
import { Badge, Button, Input, Label, Notice, Section, Select, StatusDot } from '@marsa/ui';
import { Info } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { ContactActions, ContactForm, PerLegForm, SuggestionActions, type Option } from './forms';

export const metadata: Metadata = { title: 'Supplier' };

// A supplier and its people (B271, no mockup: built from the scorecard and Settings › Partners with the
// kit). Contacts are grouped by the leg they handle, each with its tags (modes, lanes, cargo), priority,
// default and active flags; tags suggested from past emails wait for a person. The routing preview shows,
// for a lane, mode and scope, which contact the Procurement Officer would ask for each leg, and why.

const MODE_OPTIONS: Option[] = MODES.map((m) => ({ value: m, label: CONTACT_MODE_LABEL[m] }));
const LEG_OPTIONS: Option[] = SERVICE_LEGS.map((l) => ({ value: l, label: SERVICE_LEG_LABEL[l] }));
const CARGO_OPTIONS: Option[] = CARGO_TYPES.map((c) => ({ value: c, label: CARGO_TYPE_LABEL[c] }));
const SCOPES: Option[] = [
  { value: 'door_to_door', label: 'Door to door' },
  { value: 'door_to_port', label: 'Door to port' },
  { value: 'port_to_door', label: 'Port to door' },
  { value: 'port_to_port', label: 'Port to port' },
];
const INCOTERMS = ['', 'EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];

const valuesOf = (
  c: SupplierContactRow | null,
  coverage: ContactCoverage = c?.coverage ?? EMPTY_COVERAGE,
) => ({
  name: c?.name ?? '',
  email: c?.email ?? '',
  phone: c?.phone ?? '',
  roleTitle: c?.roleTitle ?? '',
  notes: c?.notes ?? '',
  priority: String(c?.priority ?? 1),
  modes: coverage.modes,
  legs: coverage.legs,
  lanes: laneTagsText(coverage.lanes),
  cargo: coverage.cargo,
});

/** Mode, lane and cargo tags as badges; legs are the groups. */
function TagBadges({ coverage, legs }: { coverage: ContactCoverage; legs?: boolean }) {
  const tags = [
    ...(legs ? coverage.legs.map((l) => SERVICE_LEG_LABEL[l]) : []),
    ...coverage.modes.map((m) => CONTACT_MODE_LABEL[m]),
    ...coverage.lanes.map(laneTagText),
    ...coverage.cargo.map((t) => CARGO_TYPE_LABEL[t]),
  ];
  return tags.length ? (
    <span className="cluster" style={{ gap: 4 }}>
      {tags.map((t) => (
        <Badge key={t} tone="muted">
          {t}
        </Badge>
      ))}
    </span>
  ) : (
    <span className="meta">Any mode, lane and cargo</span>
  );
}

const replyLine = (c: SupplierContactRow) =>
  c.stats.asked === 0
    ? 'Not asked yet'
    : `Asked ${c.stats.asked} · replied ${Math.round((c.stats.answered / c.stats.asked) * 100)}%${
        c.stats.medianReplyHours !== null
          ? ` · median ${formatDuration(c.stats.medianReplyHours * 3600)}`
          : ''
      }`;

type Search = Record<string, string | undefined>;

/** The preview's place: a code or a name ("Jebel Ali", "DXB", "SA"), as a code and a country. */
function placeOf(text: string | undefined, mode: Mode) {
  const t = (text ?? '').trim();
  if (!t) return null;
  if (/^[A-Za-z]{2}$/.test(t))
    return { code: null, country: t.toUpperCase(), label: coverLabel(t.toUpperCase()) };
  const code = resolveLocation(t, mode);
  return code ? { code, country: code.slice(0, 2), label: locodeName(code) ?? code } : null;
}

export default async function SupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const { user, scope } = await requireAppUser(`/app/suppliers/${id}`);
  const tenant = await tenantsRepo.getTenant(scope);
  if (!isRoleInPackage('procurement_officer', tenant.package)) notFound();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supplier = await supplierContactsRepo.getSupplier(scope, id);
  if (!supplier) notFound();
  const [contacts, rules] = await Promise.all([
    supplierContactsRepo.listSupplierContacts(scope, id),
    tenantsRepo.getRules(scope),
  ]);
  const canEdit = canEditSettings(user, 'sales');
  const actingAs = user.operator ? user.name : null;
  const name = displayOrganizationName(supplier.name);
  const href = `/app/suppliers/${id}`;

  const suggestedNew = contacts.filter((c) => !c.active && c.suggestedCoverage);
  const active = contacts.filter((c) => c.active);
  const inactive = contacts.filter((c) => !c.active && !c.suggestedCoverage);
  const groups: Array<{ key: ServiceLeg | 'any'; title: string; contacts: SupplierContactRow[] }> = [
    ...SERVICE_LEGS.map((leg) => ({
      key: leg,
      title: SERVICE_LEG_LABEL[leg],
      contacts: active.filter((c) => c.coverage.legs.includes(leg)),
    })),
    {
      key: 'any' as const,
      title: 'Any leg',
      contacts: active.filter((c) => c.coverage.legs.length === 0),
    },
  ].filter((g) => g.contacts.length > 0);
  const hasDefault = active.some((c) => c.isDefault);

  // The contact being added or changed (`?contact=new` or its id), or a suggestion being edited.
  const editing = sp.contact === 'new' ? null : (contacts.find((c) => c.id === sp.contact) ?? null);
  const editingSuggestion = Boolean(editing?.suggestedCoverage && sp.suggestion === '1');
  const formOpen = canEdit && (sp.contact === 'new' || editing !== null);

  // ---------- Routing preview ----------
  const pMode = (MODES as readonly string[]).includes(sp.mode ?? '') ? (sp.mode as Mode) : 'sea_fcl';
  const pScope = SCOPES.some((s) => s.value === sp.scope) ? sp.scope! : 'door_to_door';
  const pIncoterm = INCOTERMS.includes((sp.incoterm ?? '').toUpperCase())
    ? (sp.incoterm ?? '').toUpperCase()
    : '';
  const pCargo = (CARGO_TYPES as readonly string[]).includes(sp.cargo ?? '')
    ? (sp.cargo as CargoType)
    : 'general';
  const from = placeOf(sp.from, pMode);
  const to = placeOf(sp.to, pMode);
  const asked = sp.from !== undefined || sp.to !== undefined;
  const preview =
    from && to
      ? (() => {
          const direction =
            from.country === tenant.country
              ? 'export'
              : to.country === tenant.country
                ? 'import'
                : 'cross_trade';
          const plan = planLegs({
            mode: pMode,
            direction,
            incoterm: pIncoterm || null,
            serviceScope: pScope,
            originCountry: from.country,
            destinationCountry: to.country,
            homeCountry: tenant.country,
            ownTariff: rules.procurement.ownTariff,
          });
          const routable = contacts.map((c) => ({
            id: c.id,
            name: c.name,
            email: c.email,
            active: c.active,
            isDefault: c.isDefault,
            priority: c.priority,
            coverage: c.coverage,
            stats: c.stats,
          }));
          return plan.legs.map((leg) => ({
            key: leg.key as LegKey,
            label:
              leg.key === 'bundle'
                ? `All-in from an agent (${leg.covers.map((l) => LEG_LABEL[l].toLowerCase()).join(', ')})`
                : LEG_LABEL[leg.key],
            own: leg.source === 'own_tariff',
            usual: leg.supplierTypes.includes(supplier.type),
            routing: routeSupplier(supplier, routable, {
              mode: pMode,
              leg: leg.key,
              covers: leg.covers,
              origin: { code: from.code, country: from.country },
              destination: { code: to.code, country: to.country },
              cargo: [pCargo],
            }),
          }));
        })()
      : null;

  const contactItem = (c: SupplierContactRow, layout: string, group: string) => (
    <li key={`${group}-${c.id}`} className="item stack" style={{ alignItems: 'stretch', gap: 6 }}>
      <div className="cluster" style={{ justifyContent: 'space-between', gap: 8 }}>
        <span className="stack" style={{ gap: 2 }}>
          <span className="cluster" style={{ gap: 6 }}>
            <strong>{c.name}</strong>
            {c.isDefault ? <Badge tone="info">Default</Badge> : null}
            {!c.active ? <Badge tone="warn">Inactive</Badge> : null}
            <span className="meta">Priority {c.priority}</span>
          </span>
          <span className="meta">{[c.roleTitle, c.email, c.phone].filter(Boolean).join(' · ')}</span>
        </span>
        {canEdit ? (
          <ContactActions
            supplierId={id}
            contactId={c.id}
            name={c.name}
            active={c.active}
            isDefault={c.isDefault}
            editHref={`${href}?contact=${c.id}#contact-form-${layout}`}
            actingAs={actingAs}
          />
        ) : null}
      </div>
      <TagBadges coverage={c.coverage} legs={group === 'inactive'} />
      {c.notes ? <span className="meta">{c.notes}</span> : null}
      <span className="meta">{replyLine(c)}</span>
      {c.active && c.suggestedCoverage ? <SuggestionLine c={c} layout={layout} /> : null}
    </li>
  );

  const SuggestionLine = ({ c, layout }: { c: SupplierContactRow; layout: string }) => (
    <div className="panel pad stack" style={{ gap: 6 }}>
      <span className="meta">Suggested from past emails:</span>
      <TagBadges coverage={c.suggestedCoverage!} legs />
      {canEdit ? (
        <SuggestionActions
          supplierId={id}
          contactId={c.id}
          name={c.name}
          editHref={`${href}?contact=${c.id}&suggestion=1#contact-form-${layout}`}
          actingAs={actingAs}
        />
      ) : null}
    </div>
  );

  const routingCell = (r: ContactRouting): ReactNode =>
    r.kind === 'needs_pick' ? (
      <StatusDot tone="warn">Needs a human pick: no contact fits and no default</StatusDot>
    ) : (
      <span className="stack" style={{ gap: 2 }}>
        <span>
          <strong>{r.picks.map((p) => p.name).join(', ')}</strong>
          {r.kind === 'fallback' ? (
            <>
              {' '}
              <Badge tone="warn">Fallback</Badge>
            </>
          ) : null}
        </span>
        <span className="meta">{r.picks.map((p) => p.reason).join(' / ')}</span>
      </span>
    );

  const body = (layout: 'd' | 'm') => (
    <div className="stack" style={{ gap: 16 }}>
      <p className="meta" style={{ margin: 0 }}>
        {SUPPLIER_TYPE_LABEL[supplier.type]}
        {supplier.country
          ? ` · ${laneTagLabel({ side: 'any', level: 'country', code: supplier.country })}`
          : ''}{' '}
        · {contacts.length} contact
        {contacts.length === 1 ? '' : 's'}.{' '}
        <a href="/app/suppliers" className="lnk">
          Supplier scorecard
        </a>
        {canEdit ? (
          <>
            {' · '}
            <a href={`/app/settings/partners?partner=${id}#partner-form`} className="lnk">
              Company details
            </a>
          </>
        ) : null}
      </p>
      <p className="meta" style={{ margin: 0 }}>
        Each leg of a rate request goes to the contact tagged for it: the most specific lane first (port or
        airport, city, country, region), then priority. With no contact tagged for a leg, the default is asked
        and the request is flagged. Nothing is sent before someone approves it.
      </p>
      {!hasDefault && active.length > 0 ? (
        <Notice tone="warn" icon={<Info size={18} aria-hidden />} title="No default contact">
          When no contact is tagged for a leg, nobody can be asked and a person has to pick. Make one contact
          the default.
        </Notice>
      ) : null}

      <Section
        title="Contacts"
        count={active.length}
        action={
          canEdit && !formOpen ? (
            <Button href={`${href}?contact=new#contact-form-${layout}`} size="sm">
              Add a contact
            </Button>
          ) : null
        }
      >
        {formOpen ? (
          <div id={`contact-form-${layout}`}>
            <ContactForm
              supplierId={id}
              contactId={editing?.id ?? null}
              values={editingSuggestion ? valuesOf(editing, editing!.suggestedCoverage!) : valuesOf(editing)}
              confirmingSuggestion={editingSuggestion}
              options={{ modes: MODE_OPTIONS, legs: LEG_OPTIONS, cargo: CARGO_OPTIONS }}
              actingAs={actingAs}
              closeHref={href}
            />
          </div>
        ) : null}
        {canEdit ? (
          <PerLegForm supplierId={id} value={supplier.contactsPerLeg} actingAs={actingAs} />
        ) : (
          <p className="meta" style={{ margin: 0 }}>
            Asks{' '}
            {supplier.contactsPerLeg === 1
              ? 'the top contact'
              : `the top ${supplier.contactsPerLeg} contacts`}{' '}
            for each leg.
          </p>
        )}
        {groups.length === 0 ? (
          <p className="meta" style={{ margin: 0 }}>
            No active contacts. Requests go to the company address until you add one.
          </p>
        ) : (
          groups.map((g) => (
            <div key={g.key} className="stack" style={{ gap: 8 }}>
              <h3 className="h2">{g.title}</h3>
              <ul className="group plain-list" aria-label={`Contacts: ${g.title}`}>
                {g.contacts.map((c) => contactItem(c, layout, g.key))}
              </ul>
            </div>
          ))
        )}
      </Section>

      {suggestedNew.length ? (
        <Section title="Suggested from past emails" count={suggestedNew.length}>
          <p className="meta" style={{ margin: 0 }}>
            People at {name} who sent you prices before, with the modes and lanes they quoted. They are not
            asked until you confirm.
          </p>
          <ul className="group plain-list" aria-label="Suggested contacts">
            {suggestedNew.map((c) => (
              <li key={c.id} className="item stack" style={{ alignItems: 'stretch', gap: 6 }}>
                <span className="stack" style={{ gap: 2 }}>
                  <strong>{c.name}</strong>
                  <span className="meta">{c.email}</span>
                </span>
                <SuggestionLine c={c} layout={layout} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {inactive.length ? (
        <Section title="Inactive" count={inactive.length}>
          <ul className="group plain-list" aria-label="Inactive contacts">
            {inactive.map((c) => contactItem(c, layout, 'inactive'))}
          </ul>
        </Section>
      ) : null}

      <Section title="Routing preview">
        <p className="meta" style={{ margin: 0 }}>
          Pick a lane, mode and scope to see which contact at {name} would be asked for each leg.
        </p>
        <form method="get" action={href} className="set-inset" aria-label="Routing preview">
          <div className="set-inset-fields">
            <Label label="From" help="A port, airport, city or country: Jebel Ali, DXB, AE">
              <Input
                name="from"
                defaultValue={sp.from ?? ''}
                placeholder="Jebel Ali"
                maxLength={80}
                required
              />
            </Label>
            <Label label="To" help="Dammam, Riyadh, SA">
              <Input name="to" defaultValue={sp.to ?? ''} placeholder="Dammam" maxLength={80} required />
            </Label>
            <Label label="Mode">
              <Select name="mode" defaultValue={pMode} options={MODE_OPTIONS} />
            </Label>
            <Label label="Scope">
              <Select name="scope" defaultValue={pScope} options={SCOPES} />
            </Label>
            <Label label="Incoterm" help="Optional: decides which legs your customer pays">
              <Select
                name="incoterm"
                defaultValue={pIncoterm}
                options={INCOTERMS.map((t) => ({ value: t, label: t || 'Not given' }))}
              />
            </Label>
            <Label label="Cargo">
              <Select name="cargo" defaultValue={pCargo} options={CARGO_OPTIONS} />
            </Label>
          </div>
          <div className="set-row-actions">
            <Button type="submit" variant="secondary">
              Preview
            </Button>
          </div>
        </form>
        {asked && (!from || !to) ? (
          <p className="err" role="alert">
            {!from ? `“${sp.from ?? ''}” is not a place Marsa knows. ` : ''}
            {!to ? `“${sp.to ?? ''}” is not a place Marsa knows.` : ''}
          </p>
        ) : null}
        {preview
          ? (() => {
              const legNote = (row: (typeof preview)[number]) =>
                row.own ? (
                  <span className="meta">Priced from your own tariff: suppliers are not asked</span>
                ) : !row.usual ? (
                  <span className="meta">
                    A {SUPPLIER_TYPE_LABEL[supplier.type].toLowerCase()} is not usually asked for this leg
                  </span>
                ) : null;
              const label = `Routing preview: ${from!.label} → ${to!.label}`;
              // On a phone, one leg per row of the list: a two-column table would clip the reasons.
              return layout === 'm' ? (
                <ul className="group plain-list" aria-label={label}>
                  {preview.map((row) => (
                    <li key={row.key} className="item stack" style={{ alignItems: 'stretch', gap: 6 }}>
                      <strong>{row.label}</strong>
                      {legNote(row)}
                      {routingCell(row.routing)}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="panel tbl-wrap" tabIndex={0}>
                  <table className="tbl compact" aria-label={label}>
                    <thead>
                      <tr>
                        <th scope="col">Leg</th>
                        <th scope="col">Would be asked</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((row) => (
                        <tr key={row.key}>
                          <td>
                            <div className="stack" style={{ gap: 2 }}>
                              <strong>{row.label}</strong>
                              {legNote(row)}
                            </div>
                          </td>
                          <td>{routingCell(row.routing)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()
          : null}
      </Section>
    </div>
  );

  return (
    <AppScreen
      active="quotes"
      mobile={{
        title: name,
        back: { href: '/app/suppliers', label: 'Suppliers' },
        body: body('m'),
      }}
      desktop={
        <div className="stack" style={{ gap: 16 }}>
          <header className="page-head">
            <div className="page-head-text">
              <h1 className="h1 sm">{name}</h1>
            </div>
          </header>
          {body('d')}
        </div>
      }
    />
  );
}
