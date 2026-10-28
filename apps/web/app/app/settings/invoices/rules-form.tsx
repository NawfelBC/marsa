'use client';

import { Input, InputWithSuffix, Label, Switch, Textarea } from '@marsa/ui/legacy';
import { SectionForm } from '../_components/section-form';
import { saveInvoiceRulesAction } from './rules-actions';

// The Settings mockup's "Invoices and VAT" card: the checks the Accounts Payable Officer runs.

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
        <>
          <div className="st-fields">
            <Label label="Flag differences above" error={err('flagDifferencesAboveMinor')}>
              <InputWithSuffix
                name="flagDifferencesAboveMinor"
                suffix={values.currency}
                inputMode="decimal"
                defaultValue={v('flagDifferencesAboveMinor', values.flagDifferencesAbove)}
                disabled={!canEdit}
              />
            </Label>
            <Label label="or above" error={err('expectedCostThreshold.percent')}>
              <InputWithSuffix
                name="expectedCostThreshold.percent"
                suffix="%"
                inputMode="decimal"
                defaultValue={v('expectedCostThreshold.percent', values.flagPercent)}
                disabled={!canEdit}
              />
            </Label>
            <Label label="UAE VAT rate" error={err('vatRatePercent')}>
              <InputWithSuffix
                name="vatRatePercent"
                suffix="%"
                inputMode="decimal"
                defaultValue={v('vatRatePercent', values.vatRatePercent)}
                disabled={!canEdit}
              />
            </Label>
            <Label label="Clean invoices batched daily at" error={err('invoiceBatchTime')}>
              <Input
                name="invoiceBatchTime"
                type="time"
                defaultValue={v('invoiceBatchTime', values.invoiceBatchTime)}
                disabled={!canEdit}
              />
            </Label>
            <Label label="Look for duplicates over" error={err('duplicateWindowDays')}>
              <InputWithSuffix
                name="duplicateWindowDays"
                suffix="days"
                inputMode="numeric"
                defaultValue={v('duplicateWindowDays', values.duplicateWindowDays)}
                disabled={!canEdit}
              />
            </Label>
            <Label label="Unbilled costs flagged from" error={err('unbilledMinimumMinor')}>
              <InputWithSuffix
                name="unbilledMinimumMinor"
                suffix={values.currency}
                inputMode="decimal"
                defaultValue={v('unbilledMinimumMinor', values.unbilledMinimum)}
                disabled={!canEdit}
              />
            </Label>
          </div>
          <div className="m-row">
            <div className="m-row-main">
              <span className="m-title" style={{ fontSize: 14 }}>
                Require supplier tax number (TRN) on UAE invoices
              </span>
              <span className="m-desc">Invoices without one are held for review</span>
            </div>
            <Switch
              name="requireSupplierTrnForUae"
              label="Require supplier tax number (TRN) on UAE invoices"
              defaultChecked={on('requireSupplierTrnForUae', values.requireSupplierTrnForUae)}
              disabled={!canEdit}
            />
          </div>
          {isOperator ? (
            <Label
              label={`Exchange rates to ${values.fxBase}`}
              help="One per line, like USD 3.6725. Only your operator changes these."
              error={err('fx.rates')}
            >
              <Textarea name="fx.rates" rows={3} defaultValue={v('fx.rates', fxText)} />
            </Label>
          ) : (
            <div className="m-row">
              <div className="m-row-main">
                <span className="m-title" style={{ fontSize: 14 }}>
                  Exchange rates to {values.fxBase}
                </span>
                <span className="m-desc">
                  {values.fxRates.length
                    ? values.fxRates.map(([c, r]) => `${c} ${r}`).join(' · ')
                    : 'None yet'}{' '}
                  · set by your operator
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </SectionForm>
  );
}
