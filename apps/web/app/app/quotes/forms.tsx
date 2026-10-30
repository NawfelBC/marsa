'use client';

import { Button, DateInput, Dialog, Input, Label, Select, StatusDot, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { LOST_REASON_LABEL, LOST_REASONS } from './_lib/outcome';
import {
  dismissSuggestionAction,
  markLostAction,
  markWonAction,
  newQuoteAction,
  type NewQuoteState,
  type OutcomeState,
} from './actions';

const initial: OutcomeState = { error: null };

function Result({ state }: { state: OutcomeState }) {
  if (state.error)
    return (
      <span className="ap-err" role="alert">
        {state.error}
      </span>
    );
  return state.done ? (
    <span role="status">
      <StatusDot tone="ok">{state.done}</StatusDot>
    </span>
  ) : null;
}

function OperatorConfirm({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="check">
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {actingAs}
    </label>
  ) : null;
}

type Suggestion = {
  outcome: 'won' | 'lost';
  text: string;
  optionIndex: number | null;
  reason: (typeof LOST_REASONS)[number] | null;
};

/**
 * "Mark as lost" and "Mark as won" (02 §2.9, design/screens/QuoteDetail header): the customer answered
 * outside Marsa. Each opens a dialog with what the outcome needs; the dialog is the confirmation.
 */
export function OutcomeButtons({
  quoteId,
  options,
  shipmentRef,
  actingAs,
  suggestion = null,
}: {
  quoteId: string;
  options: Array<{ index: number; label: string }>;
  /** The quote's job, if it has one already (it is linked, not created). */
  shipmentRef: string | null;
  actingAs: string | null;
  /** What the Sales Coordinator read in the customer's reply: prefills the dialogs (02 §3.8). */
  suggestion?: Suggestion | null;
}) {
  const [open, setOpen] = useState<'won' | 'lost' | null>(null);
  const [won, wonAction, winning] = useActionState(markWonAction, initial);
  const [lost, lostAction, losing] = useActionState(markLostAction, initial);
  const close = () => setOpen(null);
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen('lost')}>
        Mark as lost
      </Button>
      <Button onClick={() => setOpen('won')}>Mark as won</Button>
      <Dialog
        open={open === 'won'}
        onClose={close}
        title="Mark this quote won?"
        description={
          shipmentRef
            ? `The quote is closed as won and linked to shipment ${shipmentRef}.`
            : 'The quote is closed as won and linked to the shipment you type, or to a new booking.'
        }
      >
        <form action={wonAction} className="stack" style={{ gap: 12 }} aria-label="Mark won">
          <input type="hidden" name="quoteId" value={quoteId} />
          {options.length > 1 ? (
            <Label label="Option the customer took">
              <Select
                name="optionIndex"
                required
                placeholder="Choose…"
                defaultValue={
                  suggestion?.outcome === 'won' && suggestion.optionIndex !== null
                    ? String(suggestion.optionIndex)
                    : undefined
                }
                options={options.map((o) => ({ value: String(o.index), label: o.label }))}
              />
            </Label>
          ) : options.length === 1 ? (
            <input type="hidden" name="optionIndex" value="0" />
          ) : null}
          {shipmentRef ? null : (
            <Label label="Shipment" help="Leave empty to open a new booking">
              <Input name="shipmentRef" placeholder="KCS-10412" maxLength={40} autoComplete="off" />
            </Label>
          )}
          <OperatorConfirm actingAs={actingAs} />
          <Result state={won} />
          <div className="dlg-actions">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={winning}>
              Mark won
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog
        open={open === 'lost'}
        onClose={close}
        title="Mark this quote lost?"
        description="The quote is closed as lost, with the reason you choose."
      >
        <form action={lostAction} className="stack" style={{ gap: 12 }} aria-label="Mark lost">
          <input type="hidden" name="quoteId" value={quoteId} />
          <Label label="Why was it lost?">
            <Select
              name="reason"
              required
              placeholder="Choose…"
              defaultValue={suggestion?.outcome === 'lost' ? (suggestion.reason ?? undefined) : undefined}
              options={LOST_REASONS.map((r) => ({ value: r, label: LOST_REASON_LABEL[r] }))}
            />
          </Label>
          <OperatorConfirm actingAs={actingAs} />
          <Result state={lost} />
          <div className="dlg-actions">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={losing}>
              Mark lost
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/** The Sales Coordinator's reading of the customer's reply, to confirm with the buttons above, or dismiss. */
export function SuggestionNote({
  quoteId,
  suggestion,
  actingAs,
}: {
  quoteId: string;
  suggestion: Suggestion;
  actingAs: string | null;
}) {
  const [notRight, notRightAction, dismissing] = useActionState(dismissSuggestionAction, initial);
  return (
    <div className="panel pad stack" style={{ gap: 8 }} role="note" aria-label="Suggested outcome">
      <span className="meta c-accent">Sales Coordinator suggests: {suggestion.outcome}</span>
      <span>{suggestion.text}</span>
      <form action={notRightAction} className="cluster" style={{ gap: 8 }}>
        <input type="hidden" name="quoteId" value={quoteId} />
        <span className="meta">Confirm with Mark as {suggestion.outcome}, or</span>
        <OperatorConfirm actingAs={actingAs} />
        <Button type="submit" variant="ghost" size="sm" loading={dismissing}>
          Not right
        </Button>
        <Result state={notRight} />
      </form>
    </div>
  );
}

const MODES = [
  { value: 'sea_fcl', label: 'Sea FCL' },
  { value: 'sea_lcl', label: 'Sea LCL' },
  { value: 'air', label: 'Air' },
  { value: 'road', label: 'Road' },
] as const;

/**
 * "New quote" (02 §2.9, design/screens/QuoteNew): customer, mode and route, the cargo in plain words and
 * when it is ready. The Pricing Officer reads the cargo and prices it from the rate sheets, so the price
 * appears on the draft, not while typing.
 */
export function NewQuoteForm({
  requestKey,
  customers,
  customerId,
  actingAs,
}: {
  requestKey: string;
  customers: Array<{ id: string; name: string }>;
  /** Chosen already when the form opens from a customer's page. */
  customerId?: string | undefined;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(newQuoteAction, { error: null } as NewQuoteState);
  const err = (k: string) => state.fieldErrors?.[k];
  const typed = (k: string) => state.submitted?.[k] || undefined;
  return (
    // Re-keyed after a refused submit, so the fields start again from what was typed.
    <form key={JSON.stringify(state.submitted ?? {})} action={action} className="form-cols">
      <input type="hidden" name="requestKey" value={requestKey} />
      <div className="form-main" role="group" aria-label="Quote details">
        <fieldset className="fs">
          <legend>Customer and route</legend>
          <div className="grid2">
            <Label label="Customer" error={err('customerId')}>
              <Select
                name="customerId"
                required
                placeholder="Choose…"
                defaultValue={typed('customerId') ?? customerId}
                options={customers.map((c) => ({ value: c.id, label: c.name }))}
              />
            </Label>
          </div>
          <fieldset className="fs-inline">
            <legend>Mode</legend>
            <div className="seg">
              {MODES.map((m, i) => (
                <label key={m.value}>
                  <input
                    type="radio"
                    name="mode"
                    value={m.value}
                    required={i === 0}
                    defaultChecked={typed('mode') === m.value}
                  />
                  {m.label}
                </label>
              ))}
            </div>
            {err('mode') ? <span className="ap-err">{err('mode')}</span> : null}
          </fieldset>
          <div className="grid2">
            <Label label="From" error={err('origin')}>
              <Input
                name="origin"
                required
                maxLength={80}
                placeholder="Dubai (DXB)"
                defaultValue={typed('origin')}
              />
            </Label>
            <Label label="To" error={err('destination')}>
              <Input
                name="destination"
                required
                maxLength={80}
                placeholder="Frankfurt (FRA)"
                defaultValue={typed('destination')}
              />
            </Label>
          </div>
        </fieldset>
        <fieldset className="fs">
          <legend>Cargo</legend>
          <Label
            label="Cargo"
            hideLabel
            error={err('cargo')}
            help="Pieces, size, weight and what it is, as the customer said it"
          >
            <Textarea
              name="cargo"
              required
              rows={4}
              maxLength={2000}
              placeholder="3 pallets 120x80x100 cm, total 420 kg, machine spare parts"
              defaultValue={typed('cargo')}
            />
          </Label>
        </fieldset>
        <fieldset className="fs">
          <legend>Dates</legend>
          <div className="grid2">
            <Label label="Cargo ready" error={err('readyDate')} help="Optional">
              <DateInput name="readyDate" defaultValue={typed('readyDate')} />
            </Label>
          </div>
        </fieldset>
      </div>
      <aside className="form-aside">
        <section className="panel" aria-label="How it is priced">
          <div className="kpi">
            <span className="meta">Priced by the Pricing Officer</span>
            <span>
              From your rate sheets and margin rules, with the chargeable weight worked out from the cargo.
            </span>
          </div>
          <div className="kpi">
            <span className="meta">Checks</span>
            <span>Margin floor, rate validity and the cargo details, before you approve.</span>
          </div>
        </section>
        <div className="form-submit">
          <OperatorConfirm actingAs={actingAs} />
          {state.error ? (
            <span className="ap-err" role="alert">
              {state.error}
            </span>
          ) : null}
          <Button type="submit" variant="primary" size="lg" block loading={pending}>
            Create draft
          </Button>
          <span className="meta">The draft goes to Approvals. Nothing is sent yet.</span>
        </div>
      </aside>
    </form>
  );
}
