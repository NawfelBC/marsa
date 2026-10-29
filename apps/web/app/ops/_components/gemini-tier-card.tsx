import { paidTierRequired } from '@marsa/ai';
import { platformSettingsRepo, type OperatorDb } from '@marsa/db';
import { Panel, Section, StatusDot } from '@marsa/ui';
import { env } from '@/lib/server';
import { setGeminiPaidTierAction } from '../actions';
import { opsAgo } from '../_lib/format';
import { OpsForm } from '../tenants/forms';

// /ops (06 §3): the switch that lets client tenants' data reach Gemini. Only flip it on once the AI Studio
// project has billing enabled; free-tier prompts may be used for training. It overrides
// GEMINI_PAID_TIER_CONFIRMED once set.

export async function GeminiTierCard({ op, now }: { op: OperatorDb; now: Date }) {
  const e = env();
  const setting = await platformSettingsRepo.getSetting(op, 'gemini_paid_tier_confirmed');
  const confirmed = setting?.enabled ?? e.GEMINI_PAID_TIER_CONFIRMED;
  const deployed = paidTierRequired(e, false);
  const source = setting
    ? `set in /ops ${opsAgo(setting.updatedAt, now)}`
    : `from GEMINI_PAID_TIER_CONFIRMED=${e.GEMINI_PAID_TIER_CONFIRMED}`;
  return (
    <Section title="Gemini paid tier">
      <Panel className="ops-ctl-panel">
        <div className="ctl">
          <div>
            <b>{confirmed ? 'Confirmed' : 'Not confirmed'}</b>
            <span className="d">
              {deployed
                ? `Client tenants' AI calls need it confirmed · ${source}`
                : `Not enforced on APP_ENV=${e.APP_ENV} · ${source}`}
            </span>
          </div>
          <StatusDot tone={confirmed ? 'ok' : 'warn'}>{confirmed ? 'On' : 'Off'}</StatusDot>
        </div>
        <OpsForm
          className="ops-ctl-form"
          action={setGeminiPaidTierAction}
          hidden={{ confirmed: confirmed ? 'off' : 'on' }}
          submit={confirmed ? 'Withdraw confirmation' : 'Confirm paid tier'}
          variant={confirmed ? 'secondary' : 'primary'}
          size="sm"
          confirm={
            confirmed
              ? {
                  title: 'Withdraw the paid tier confirmation?',
                  description: 'AI calls for client tenants will be refused until it is confirmed again.',
                }
              : {
                  title: 'Confirm the Gemini paid tier?',
                  description:
                    'Only confirm once billing is enabled on the AI Studio project. Client tenants’ data will then be sent to Gemini.',
                }
          }
        />
      </Panel>
    </Section>
  );
}
