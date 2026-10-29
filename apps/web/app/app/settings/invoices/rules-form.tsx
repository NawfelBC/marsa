'use client';

import { Input, InputWithSuffix, Switch, Textarea } from '@marsa/ui';
import { FieldRow, SettingsSection, SwitchRow, ValueRow } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import { saveInvoiceRulesAction } from './rules-actions';

// Invoices and VAT: the checks the Accounts Payable Officer runs, in the Settings design's rows.

export interface InvoiceRuleValues {
  currency: string;
  flagDifferencesAbove: number;
  flagPercent: number;
  vatRatePercent: number;
  requireSupplierTrnForUae: boolean;
  duplicateWindowDays: number;
  invoiceBatchTime: string;
  unbilledMinimum: number;
  fxBase: string;
  fxRates: Array<[string, number]>;
}

export function InvoiceRulesForm({
  values,
  canEdit,
  isOperator,
  actingAs,
}: {
  values: InvoiceRuleValues;
  canEdit: boolean;
  isOperator: boolean;
  actingAs: string | null;
}) {
  const fxText = values.fxRates.map(([code, rate]) => `${code} ${rate}`).join('\n');
  return (
    <SectionForm action={saveInvoiceRulesAction} canEdit={canEdit} actingAs={actingAs} label="Invoice checks">
      {({ v, on, err }) => (
        <SettingsSection
          title="Invoice checks"
          meta="Run by the Accounts Payable Officer on every supplier invoice before it can be posted."
        >
          <FieldRow
            label="Flag differences above"
            help="Against the cost expected from the quote"
            error={err('flagDifferencesAboveMinor')}
          >
            <InputWithSuffix
              name="flagDifferencesAboveMinor"
              suffix={values.currency}
              inputMode="decimal"
              defaultValue={v('flagDifferencesAboveMinor', values.flagDifferencesAbove)}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow label="or above" help="Of the expected cost" error={err('expectedCostThreshold.percent')}>
            <InputWithSuffix
              name="expectedCostThreshold.percent"
              suffix="%"
              inputMode="decimal"
              defaultValue={v('expectedCostThreshold.percent', values.flagPercent)}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow label="UAE VAT rate" error={err('vatRatePercent')}>
            <InputWithSuffix
              name="vatRatePercent"
              suffix="%"
              inputMode="decimal"
              defaultValue={v('vatRatePercent', values.vatRatePercent)}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow
            label="Clean invoices batched daily at"
            help="One batch for your accounts team to approve"
            error={err('invoiceBatchTime')}
          >
            <Input
              name="invoiceBatchTime"
              type="time"
              defaultValue={v('invoiceBatchTime', values.invoiceBatchTime)}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow
            label="Look for duplicates over"
            help="The same supplier and invoice number within this window; the same file at any time"
            error={err('duplicateWindowDays')}
          >
            <InputWithSuffix
              name="duplicateWindowDays"
              suffix="days"
              inputMode="numeric"
              defaultValue={v('duplicateWindowDays', values.duplicateWindowDays)}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow
            label="Unbilled costs flagged from"
            help="Costs on a shipment that no customer invoice covers"
            error={err('unbilledMinimumMinor')}
          >
            <InputWithSuffix
              name="unbilledMinimumMinor"
              suffix={values.currency}
              inputMode="decimal"
              defaultValue={v('unbilledMinimumMinor', values.unbilledMinimum)}
              disabled={!canEdit}
            />
          </FieldRow>
          <SwitchRow
            label="Require supplier tax number (TRN) on UAE invoices"
            help="Invoices without one are held for review"
          >
            <Switch
              name="requireSupplierTrnForUae"
              label="Require supplier tax number (TRN) on UAE invoices"
              defaultChecked={on('requireSupplierTrnForUae', values.requireSupplierTrnForUae)}
              disabled={!canEdit}
            />
          </SwitchRow>
          {isOperator ? (
            <FieldRow
              label={`Exchange rates to ${values.fxBase}`}
              help="One per line, like USD 3.6725. Only your operator changes these."
              error={err('fx.rates')}
              wide
            >
              <Textarea name="fx.rates" rows={3} defaultValue={v('fx.rates', fxText)} />
            </FieldRow>
          ) : (
            <ValueRow label={`Exchange rates to ${values.fxBase}`} help="Set by your operator">
              <span className="num">
                {values.fxRates.length ? values.fxRates.map(([c, r]) => `${c} ${r}`).join(' · ') : 'None yet'}
              </span>
            </ValueRow>
          )}
        </SettingsSection>
      )}
    </SectionForm>
  );
}
