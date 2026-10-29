'use client';

import { NOTHING_LEAVES_STATEMENT, NOTHING_LEAVES_UNLESS_POLICY } from '@marsa/core/copy';
import { InputWithSuffix, Label, Select, Switch } from '@marsa/ui';
import { FieldRow, SettingsSection, SwitchRow } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import { saveApprovalsAction } from './actions';

// Approval limits (design/screens/Settings' rows): what needs a person, sending without approval (locked
// until the operator unlocks it, D7), then the limits per role and how long a decision waits.

export interface ApprovalValues {
  currency: string;
  belowMinimumMarginRequires: 'manager' | 'owner';
  managers: string;
  owners: string;
  limits: Array<{ kind: string; label: string; staffMax: number; managerMax: number }>;
  submitTenderRole: 'staff' | 'manager' | 'owner';
  expiryHours: { send_quote: number; send_chase: number; send_followup: number; default: number };
  /** Chases may be ticked and approved together in the queue (`bulkApproveKinds`). */
  bulkChases: boolean;
  policies: {
    allowPolicyApprovals: boolean;
    autoSendRoutineChases: boolean;
    autoPostCleanInvoices: boolean;
    autoReplyStatus: boolean;
    instantPrices: boolean;
  };
}

const LOCKED = 'Available after your go-live review with your operator';

const WAITS = [
  ['send_quote', 'A quote waits'],
  ['send_chase', 'A chase waits'],
  ['send_followup', 'A follow-up waits'],
  ['default', 'Anything else waits'],
] as const;

export function ApprovalsForm({
  values,
  canEdit,
  isOperator,
  actingAs,
}: {
  values: ApprovalValues;
  canEdit: boolean;
  isOperator: boolean;
  actingAs: string | null;
}) {
  const p = values.policies;
  // Policies stay off for clients; the operator switches them on after the go-live review (§2.5.3).
  const policyLocked = !isOperator;
  const policyReason = isOperator
    ? p.allowPolicyApprovals
      ? undefined
      : 'Allow policy approvals first'
    : p.allowPolicyApprovals
      ? 'Your Marsa operator changes this.'
      : LOCKED;
  // Clients read the policies' state; only the operator changes them (D7).
  const lock = !p.allowPolicyApprovals ? 'Locked' : policyLocked ? 'Set by your operator' : undefined;
  const policiesOn =
    p.allowPolicyApprovals && (p.autoSendRoutineChases || p.autoPostCleanInvoices || p.autoReplyStatus);
  return (
    <SectionForm
      action={saveApprovalsAction}
      canEdit={canEdit}
      actingAs={actingAs}
      label="Approvals settings"
      readOnly="Only the owner can change approval limits."
    >
      {({ v, on, err }) => (
        <>
          <SettingsSection
            title="What needs a person"
            meta={policiesOn ? NOTHING_LEAVES_UNLESS_POLICY : NOTHING_LEAVES_STATEMENT}
          >
            <SwitchRow
              label="Every quote to a customer"
              help="Recommended while your team gets used to the crew"
              lock="Always on"
            >
              <Switch
                label="Every quote to a customer"
                checked
                disabled
                disabledReason="Always on in this version"
              />
            </SwitchRow>
            <FieldRow
              label="Quotes below the minimum margin go to"
              help={values.belowMinimumMarginRequires === 'owner' ? values.owners : values.managers}
              error={err('belowMinimumMarginRequires')}
            >
              <Select
                name="belowMinimumMarginRequires"
                defaultValue={v('belowMinimumMarginRequires', values.belowMinimumMarginRequires)}
                disabled={!canEdit}
                options={[
                  { value: 'manager', label: 'A manager' },
                  { value: 'owner', label: 'The owner' },
                ]}
              />
            </FieldRow>
            <SwitchRow
              label="Approve several chases at once"
              help="Tick routine chases in the queue and approve them together; each is still recorded on its own"
            >
              <Switch
                name="bulkChases"
                label="Approve several chases at once"
                defaultChecked={on('bulkChases', values.bulkChases)}
                disabled={!canEdit}
              />
            </SwitchRow>
          </SettingsSection>

          <SettingsSection
            title="Sending without approval"
            locked={!p.allowPolicyApprovals}
            meta={
              p.allowPolicyApprovals
                ? 'Unlocked by your operator after the go-live review. Each send is still recorded.'
                : 'Locked. Available after your go-live review. Only your Marsa operator can unlock this.'
            }
          >
            {isOperator ? (
              <SwitchRow
                label="Allow policy approvals"
                help="Your operator’s switch after the go-live review"
              >
                <Switch
                  name="policies.allowPolicyApprovals"
                  label="Allow policy approvals"
                  defaultChecked={on('policies.allowPolicyApprovals', p.allowPolicyApprovals)}
                />
                {p.allowPolicyApprovals ? <input type="hidden" name="policies.editable" value="on" /> : null}
              </SwitchRow>
            ) : null}
            <SwitchRow
              label="Document chases to shippers and partners need a person"
              help={
                p.autoSendRoutineChases
                  ? 'Off: first chases to people on file go out by policy'
                  : 'Turn off to let the Shipment Controller send routine chases itself'
              }
              lock={lock}
            >
              <Switch
                name="policies.chasesReviewed"
                label="Document chases to shippers and partners need a person"
                defaultChecked={on('policies.chasesReviewed', !p.autoSendRoutineChases)}
                disabled={policyLocked || !p.allowPolicyApprovals}
                disabledReason={policyReason}
              />
            </SwitchRow>
            <SwitchRow
              label="Post invoices that pass every check without review"
              help={
                p.autoPostCleanInvoices
                  ? 'On: a clean batch within the staff limit posts by policy'
                  : 'Off: your accounts team approves each batch'
              }
              lock={lock}
            >
              <Switch
                name="policies.autoPostCleanInvoices"
                label="Post invoices that pass every check without review"
                defaultChecked={on('policies.autoPostCleanInvoices', p.autoPostCleanInvoices)}
                disabled={policyLocked || !p.allowPolicyApprovals}
                disabledReason={policyReason}
              />
            </SwitchRow>
            <SwitchRow
              label="WhatsApp status replies without review"
              help={
                p.autoReplyStatus
                  ? 'On: status answers to known contacts about their own shipment go out in fixed wording'
                  : 'Off: staff approve every reply the Customer Service Officer drafts'
              }
              lock={lock}
            >
              <Switch
                name="policies.concierge.autoReplyStatus"
                label="WhatsApp status replies without review"
                defaultChecked={on('policies.concierge.autoReplyStatus', p.autoReplyStatus)}
                disabled={policyLocked || !p.allowPolicyApprovals}
                disabledReason={policyReason}
              />
            </SwitchRow>
            <SwitchRow
              label="Instant WhatsApp prices on regular routes"
              help="Not available in this version"
              lock="Locked"
            >
              <Switch
                name="policies.concierge.instantPrices"
                label="Instant WhatsApp prices on regular routes"
                defaultChecked={on('policies.concierge.instantPrices', p.instantPrices)}
                disabled
                disabledReason={policyLocked ? LOCKED : 'Not available in this version'}
              />
            </SwitchRow>
          </SettingsSection>

          <SettingsSection
            title="Approval limits"
            meta="Up to the staff limit anyone in the team approves; up to the manager limit a manager; above it the owner."
          >
            <div role="group" aria-label="Approval limits per role">
              {values.limits.map((l) => (
                <fieldset key={l.kind} className="fr wide set-limit">
                  <legend className="sr-only">{l.label}</legend>
                  <div className="fr-text" aria-hidden="true">
                    <b>{l.label}</b>
                  </div>
                  <div className="set-pair">
                    <Label label="Staff up to" error={err(`limits.${l.kind}.staffMaxMinor`)}>
                      <InputWithSuffix
                        name={`limits.${l.kind}.staffMaxMinor`}
                        suffix={values.currency}
                        inputMode="decimal"
                        aria-label={`${l.label}: staff up to`}
                        defaultValue={v(`limits.${l.kind}.staffMaxMinor`, l.staffMax)}
                        disabled={!canEdit}
                      />
                    </Label>
                    <Label label="Manager up to" error={err(`limits.${l.kind}.managerMaxMinor`)}>
                      <InputWithSuffix
                        name={`limits.${l.kind}.managerMaxMinor`}
                        suffix={values.currency}
                        inputMode="decimal"
                        aria-label={`${l.label}: manager up to`}
                        defaultValue={v(`limits.${l.kind}.managerMaxMinor`, l.managerMax)}
                        disabled={!canEdit}
                      />
                    </Label>
                  </div>
                </fieldset>
              ))}
            </div>
            <FieldRow
              label="Tender submissions approved by"
              help="Before a tender response goes to the customer"
              error={err('limits.submit_tender.requiredRole')}
            >
              <Select
                name="limits.submit_tender.requiredRole"
                defaultValue={v('limits.submit_tender.requiredRole', values.submitTenderRole)}
                disabled={!canEdit}
                options={[
                  { value: 'staff', label: 'Anyone in the team' },
                  { value: 'manager', label: 'A manager' },
                  { value: 'owner', label: 'The owner' },
                ]}
              />
            </FieldRow>
          </SettingsSection>

          <SettingsSection
            title="How long a decision waits"
            meta="After this, a decision nobody took expires and can no longer be approved. An expired quote is offered for re-pricing."
          >
            {WAITS.map(([key, label]) => (
              <FieldRow key={key} label={label} error={err(`expiryHours.${key}`)}>
                <InputWithSuffix
                  name={`expiryHours.${key}`}
                  suffix="hours"
                  inputMode="numeric"
                  defaultValue={v(`expiryHours.${key}`, values.expiryHours[key])}
                  disabled={!canEdit}
                />
              </FieldRow>
            ))}
          </SettingsSection>
        </>
      )}
    </SectionForm>
  );
}
