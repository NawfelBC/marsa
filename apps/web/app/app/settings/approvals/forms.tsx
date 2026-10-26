'use client';

import { InputWithSuffix, Label, Select, Switch } from '@marsa/ui';
import { SectionForm } from '../_components/section-form';
import { saveApprovalsAction } from './actions';

// The Approvals section as in the Settings mockup: the switches, then the limits per role.

export interface ApprovalValues {
  currency: string;
  belowMinimumMarginRequires: 'manager' | 'owner';
  managers: string;
  owners: string;
  limits: Array<{ kind: string; label: string; staffMax: number; managerMax: number }>;
  submitTenderRole: 'staff' | 'manager' | 'owner';
  expiryHours: { send_quote: number; send_chase: number; send_followup: number; default: number };
  policies: {
    allowPolicyApprovals: boolean;
    autoSendRoutineChases: boolean;
    autoPostCleanInvoices: boolean;
    autoReplyStatus: boolean;
    instantPrices: boolean;
  };
}

const LOCKED = 'Available after your go-live review with your operator';

function Row({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="m-row">
      <div className="m-row-main">
        <span className="m-title" style={{ fontSize: 14 }}>
          {title}
        </span>
        <span className="m-desc">{desc}</span>
      </div>
      {children}
    </div>
  );
}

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
    : LOCKED;
  return (
    <SectionForm
      action={saveApprovalsAction}
      canEdit={canEdit}
      actingAs={actingAs}
      label="Approvals settings"
    >
      {({ v, on, err }) => (
        <>
          <Row title="Every quote to a customer" desc="Recommended while your team gets used to the crew">
            <Switch
              label="Every quote to a customer"
              checked
              disabled
              disabledReason="Always on in this version"
            />
          </Row>
          <Row
            title="Quotes below the minimum margin go to a manager"
            desc={values.belowMinimumMarginRequires === 'owner' ? values.owners : values.managers}
          >
            <Label label="Approved by" hideLabel error={err('belowMinimumMarginRequires')}>
              <Select
                name="belowMinimumMarginRequires"
                defaultValue={v('belowMinimumMarginRequires', values.belowMinimumMarginRequires)}
                disabled={!canEdit}
                options={[
                  { value: 'manager', label: 'A manager' },
                  { value: 'owner', label: 'The owner' },
                ]}
              />
            </Label>
          </Row>
          {isOperator ? (
            <Row title="Allow policy approvals" desc="Your operator's switch after the go-live review">
              <Switch
                name="policies.allowPolicyApprovals"
                label="Allow policy approvals"
                defaultChecked={on('policies.allowPolicyApprovals', p.allowPolicyApprovals)}
              />
            </Row>
          ) : null}
          <Row
            title="Document chases to shippers and partners"
            desc={
              p.autoSendRoutineChases
                ? 'Routine chases go out by policy'
                : 'Turn off to let the Shipment Controller send routine chases itself'
            }
          >
            <Switch
              name="policies.chasesReviewed"
              label="Document chases to shippers and partners"
              defaultChecked={on('policies.chasesReviewed', !p.autoSendRoutineChases)}
              disabled={policyLocked || !p.allowPolicyApprovals}
              disabledReason={policyReason}
            />
          </Row>
          <Row
            title="Post invoices that pass every check without review"
            desc={
              p.autoPostCleanInvoices
                ? 'On: clean invoices post by policy'
                : 'Off: accounts team approves each batch'
            }
          >
            <Switch
              name="policies.autoPostCleanInvoices"
              label="Post invoices that pass every check without review"
              defaultChecked={on('policies.autoPostCleanInvoices', p.autoPostCleanInvoices)}
              disabled={policyLocked || !p.allowPolicyApprovals}
              disabledReason={policyReason}
            />
          </Row>
          <Row
            title="WhatsApp status replies without review"
            desc={policyLocked ? LOCKED : 'Shipment status answers go out on their own'}
          >
            <Switch
              name="policies.concierge.autoReplyStatus"
              label="WhatsApp status replies without review"
              defaultChecked={on('policies.concierge.autoReplyStatus', p.autoReplyStatus)}
              disabled={policyLocked || !p.allowPolicyApprovals}
              disabledReason={policyReason}
            />
          </Row>
          <Row
            title="Instant WhatsApp prices on regular routes"
            desc={policyLocked ? LOCKED : 'Prices from your rates, sent without review'}
          >
            <Switch
              name="policies.concierge.instantPrices"
              label="Instant WhatsApp prices on regular routes"
              defaultChecked={on('policies.concierge.instantPrices', p.instantPrices)}
              disabled={policyLocked || !p.allowPolicyApprovals}
              disabledReason={policyReason}
            />
          </Row>

          <h3 className="m-h3" style={{ marginTop: 8 }}>
            Approval limits
          </h3>
          <p className="m-desc" style={{ marginTop: -8 }}>
            Up to the staff limit anyone in the team approves; up to the manager limit a manager; above it the
            owner.
          </p>
          <div className="m-tablewrap" tabIndex={0}>
            <table className="m-table st-rows">
              <caption className="m-sr">Approval limits per role</caption>
              <thead>
                <tr>
                  <th scope="col">Approval</th>
                  <th scope="col">Staff up to</th>
                  <th scope="col">Manager up to</th>
                </tr>
              </thead>
              <tbody>
                {values.limits.map((l) => (
                  <tr key={l.kind}>
                    <td>{l.label}</td>
                    <td data-label="Staff up to">
                      <Label
                        label={`${l.label}: staff up to`}
                        hideLabel
                        error={err(`limits.${l.kind}.staffMaxMinor`)}
                      >
                        <InputWithSuffix
                          name={`limits.${l.kind}.staffMaxMinor`}
                          suffix={values.currency}
                          inputMode="decimal"
                          defaultValue={v(`limits.${l.kind}.staffMaxMinor`, l.staffMax)}
                          disabled={!canEdit}
                        />
                      </Label>
                    </td>
                    <td data-label="Manager up to">
                      <Label
                        label={`${l.label}: manager up to`}
                        hideLabel
                        error={err(`limits.${l.kind}.managerMaxMinor`)}
                      >
                        <InputWithSuffix
                          name={`limits.${l.kind}.managerMaxMinor`}
                          suffix={values.currency}
                          inputMode="decimal"
                          defaultValue={v(`limits.${l.kind}.managerMaxMinor`, l.managerMax)}
                          disabled={!canEdit}
                        />
                      </Label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="st-fields">
            <Label label="Tender submissions approved by" error={err('limits.submit_tender.requiredRole')}>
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
            </Label>
            {(
              [
                ['send_quote', 'A quote waits'],
                ['send_chase', 'A chase waits'],
                ['send_followup', 'A follow-up waits'],
                ['default', 'Anything else waits'],
              ] as const
            ).map(([key, label]) => (
              <Label key={key} label={label} error={err(`expiryHours.${key}`)}>
                <InputWithSuffix
                  name={`expiryHours.${key}`}
                  suffix="hours"
                  inputMode="numeric"
                  defaultValue={v(`expiryHours.${key}`, values.expiryHours[key])}
                  disabled={!canEdit}
                />
              </Label>
            ))}
          </div>
        </>
      )}
    </SectionForm>
  );
}
