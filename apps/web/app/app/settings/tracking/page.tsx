import { canEditSettings } from '@marsa/core/roles';
import { organizationsRepo, tenantsRepo } from '@marsa/db';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection, ValueRow } from '../_components/rows';
import { TrackingForm } from './forms';

export const metadata: Metadata = { title: 'Tracking' };

// Settings › Tracking (FEATURES-WOW §6.1, §6.3): the sources (email only for now), the thresholds and the
// default free days. Agreements per customer or carrier are set with your operator and listed here.

export default async function TrackingSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/tracking');
  const rules = await tenantsRepo.getRules(scope);
  const t = rules.tracking;
  const names = new Map(
    (await Promise.all(t.agreements.map((a) => organizationsRepo.getOrganization(scope, a.organizationId))))
      .filter((o) => o !== null)
      .map((o) => [o.id, o.name]),
  );
  return (
    <SettingsFrame section="tracking">
      <SettingsSection
        title="Sources"
        meta="Where milestones come from. Other sources are added once you need them."
      >
        <ValueRow
          label="Emails and documents"
          help="Carrier and airline status emails, arrival notices, delivery orders"
        >
          {t.enabled ? 'On' : 'Off'}
        </ValueRow>
        <ValueRow
          label="Container tracking services, shipping-line APIs, live ship positions"
          help="Not connected"
        >
          Not used
        </ValueRow>
      </SettingsSection>
      <TrackingForm
        canEdit={canEditSettings(user, 'operations') || user.operator !== null}
        actingAs={user.operator ? user.name : null}
        values={{
          enabled: t.enabled,
          delayThresholdHours: t.delayThresholdHours,
          freeTimeAlertDays: t.freeTimeAlertDays,
          defaultFreeDays: t.defaultFreeDays,
          defaultDetentionFreeDays: t.defaultDetentionFreeDays,
          staleAtSeaHours: t.staleAtSeaHours,
          staleNearArrivalHours: t.staleNearArrivalHours,
        }}
      />
      <SettingsSection
        title="Free-time agreements"
        meta="Per customer or per carrier; a customer’s agreement wins. Your operator sets them with you."
      >
        {t.agreements.length === 0 ? (
          <p className="meta" style={{ margin: 0 }}>
            No agreements yet.
          </p>
        ) : (
          t.agreements.map((a) => (
            <ValueRow key={a.organizationId} label={names.get(a.organizationId) ?? 'Unknown organisation'}>
              {[
                a.freeDays !== null ? `${a.freeDays} days demurrage` : null,
                a.detentionFreeDays !== null ? `${a.detentionFreeDays} days detention` : null,
                a.perDayRateMinor !== null
                  ? `${(a.perDayRateMinor / 100).toLocaleString('en-US')} ${a.currency} a day`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ') || '—'}
            </ValueRow>
          ))
        )}
      </SettingsSection>
    </SettingsFrame>
  );
}
