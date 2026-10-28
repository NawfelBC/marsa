import { canEditSettings } from '@marsa/core/roles';
import { tenantsRepo } from '@marsa/db';
import { Card, CardHeader } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { DocumentsForm } from './forms';

export const metadata: Metadata = { title: 'Documents settings' };

const MODE: Record<string, string> = { sea: 'Sea', air: 'Air', road: 'Road' };
const STAGE: Record<string, string> = {
  quoted: 'Quote',
  booked: 'Booking',
  documents_pending: 'Documents',
  in_transit: 'Transit',
  arrived: 'Arrival',
  customs: 'Customs',
  delivered: 'Delivery',
  closed: 'Closing',
};
const CONDITION: Record<string, string> = {
  always: 'Always',
  insured: 'When insured',
  requires_certificate_of_origin: 'When the buyer needs one',
  regulated: 'Regulated goods',
  we_booked_main_freight: 'When we book the main freight',
  gcc_origin: 'Goods made in the GCC',
};
const label = (text: string) => text.replace(/_/g, ' ');

export default async function DocumentsSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/documents');
  const rules = await tenantsRepo.getRules(scope);
  const d = rules.documents;
  // The checklists per mode and direction (03 §8): read here, changed with your operator.
  const groups = new Map<string, typeof d.requirementTemplates>();
  for (const t of d.requirementTemplates) {
    const key = `${MODE[t.mode] ?? t.mode} ${t.direction}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return (
    <SettingsFrame
      section="documents"
      title="Documents"
      sub="How the Documentation Officer checks documents and when the Shipment Controller chases them. Every change is logged."
    >
      <Card as="section" aria-label="Document checks">
        <CardHeader title="Document checks" subtitle="Used by the Documentation Officer on every document" />
        <DocumentsForm
          canEdit={canEditSettings(user, 'operations') || user.operator !== null}
          actingAs={user.operator ? user.name : null}
          values={{
            weightPercent: d.weightTolerance.percent,
            weightKg: d.weightTolerance.absoluteKg,
            volumePercent: d.volumeTolerance.percent,
            volumeCbm: d.volumeTolerance.absoluteCbm,
            pieceCountExact: d.pieceCountExact,
            matchAt: Math.round(d.nameMatch.matchAt * 100),
            warnAt: Math.round(d.nameMatch.warnAt * 100),
            beforeEta: d.chaseLeadTimeHours.beforeEta,
            beforeEtd: d.chaseLeadTimeHours.beforeEtd,
          }}
        />
      </Card>
      <Card as="section" aria-label="Document checklists">
        <CardHeader
          title="Document checklists"
          subtitle={`${d.requirementTemplates.length} documents across ${groups.size} kinds of shipment. Your operator changes these with you.`}
        />
        <div className="m-tablewrap" tabIndex={0}>
          <table className="m-table st-rows">
            <caption className="m-sr">Documents each kind of shipment needs</caption>
            <thead>
              <tr>
                <th scope="col">Shipment</th>
                <th scope="col">Document</th>
                <th scope="col">Needed for</th>
                <th scope="col">When</th>
              </tr>
            </thead>
            <tbody>
              {[...groups.entries()].flatMap(([group, templates]) =>
                templates.map((t, i) => (
                  <tr key={`${group}-${t.docType}-${i}`}>
                    <td>{i === 0 ? group : ''}</td>
                    <td data-label="Document">{t.label}</td>
                    <td data-label="Needed for">{STAGE[t.requiredForStage] ?? label(t.requiredForStage)}</td>
                    <td data-label="When">{CONDITION[t.condition] ?? label(t.condition)}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </SettingsFrame>
  );
}
