'use client';

import { Button, Chip, ConfirmButton, Input, Label, Select } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { LOST_REASON_LABEL, LOST_REASONS } from './_lib/outcome';
import {
  dismissCheckinAction,
  dismissSuggestionAction,
  markLostAction,
  reviewCheckinAction,
  markWonAction,
  newQuoteAction,
  type NewQuoteState,
  type OutcomeState,
} from './actions';

const initial: OutcomeState = { error: null };

function Result({ state }: { state: OutcomeState }) {
  if (state.error)
    return (
      <span className="m-field-error" role="alert">
        {state.error}
      </span>
    );
  return state.done ? (
    <Chip tone="ok" role="status">
      {state.done}
    </Chip>
  ) : null;
}

function Confirm({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />
      As {actingAs}
    </label>
  ) : null;
}

/** "Mark won" and "Mark lost" (02 §2.9): the customer answered outside Marsa. */
export function OutcomeForms({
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
  /** What the Sales Coordinator read in the customer's reply, to confirm (02 §3.8): prefills the forms. */
  suggestion?: {
    outcome: 'won' | 'lost';
    text: string;
    optionIndex: number | null;
    reason: (typeof LOST_REASONS)[number] | null;
  } | null;
}) {
  const [won, wonAction, winning] = useActionState(markWonAction, initial);
  const [lost, lostAction, losing] = useActionState(markLostAction, initial);
  const [notRight, notRightAction, dismissing] = useActionState(dismissSuggestionAction, initial);
  return (
    <div className="m-stack" style={{ gap: 18 }}>
      {suggestion ? (
        <div className="m-inset m-stack" style={{ gap: 8 }} role="note" aria-label="Suggested outcome">
          <span className="m-meta is-accent">Sales Coordinator suggests: {suggestion.outcome}</span>
          <span className="qp-line">{suggestion.text}</span>
          <form action={notRightAction} className="m-cluster" style={{ gap: 8 }}>
            <input type="hidden" name="quoteId" value={quoteId} />
            <span className="m-desc">Confirm with Mark {suggestion.outcome} below, or</span>
            <Confirm actingAs={actingAs} />
            <Button type="submit" variant="ghost" size="sm" loading={dismissing}>
              Not right
            </Button>
            <Result state={notRight} />
          </form>
        </div>
      ) : null}
      <form action={wonAction} className="m-stack" style={{ gap: 10 }} aria-label="Mark won">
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
        {shipmentRef ? (
          <span className="m-desc">Links shipment {shipmentRef}.</span>
        ) : (
          <Label label="Shipment" help="Leave empty to open a new booking">
            <Input name="shipmentRef" placeholder="KCS-10412" maxLength={40} autoComplete="off" />
          </Label>
        )}
        <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
          <Confirm actingAs={actingAs} />
          <Result state={won} />
          <ConfirmButton
            variant="primary"
            loading={winning}
            disabled={losing}
            title="Mark this quote won?"
            description={
              shipmentRef
                ? `The quote is closed as won and linked to shipment ${shipmentRef}.`
                : 'The quote is closed as won and linked to the shipment you typed, or to a new booking.'
            }
          >
            Mark won
          </ConfirmButton>
        </div>
      </form>
      <form action={lostAction} className="m-stack" style={{ gap: 10 }} aria-label="Mark lost">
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
        <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
          <Confirm actingAs={actingAs} />
          <Result state={lost} />
          <ConfirmButton
            variant="secondary"
            loading={losing}
            disabled={winning}
            title="Mark this quote lost?"
            description="The quote is closed as lost, with the reason you chose."
          >
            Mark lost
          </ConfirmButton>
        </div>
      </form>
    </div>
  );
}

/** "New quote" (02 §2.9): customer, route and cargo in plain words; the Pricing Officer does the rest. */
export function NewQuoteForm({
  requestKey,
  customers,
  actingAs,
}: {
  requestKey: string;
  customers: Array<{ id: string; name: string }>;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(newQuoteAction, { error: null } as NewQuoteState);
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={action} className="m-stack" style={{ gap: 16 }}>
      <input type="hidden" name="requestKey" value={requestKey} />
      <div className="st-fields">
        <Label label="Customer" error={err('customerId')}>
          <Select
            name="customerId"
            required
            placeholder="Choose…"
            options={customers.map((c) => ({ value: c.id, label: c.name }))}
          />
        </Label>
        <Label label="Mode" error={err('mode')}>
          <Select
            name="mode"
            required
            placeholder="Choose…"
            options={[
              { value: 'air', label: 'Air' },
              { value: 'sea_fcl', label: 'Sea FCL' },
              { value: 'sea_lcl', label: 'Sea LCL' },
              { value: 'road', label: 'Road' },
            ]}
          />
        </Label>
        <Label label="From" error={err('origin')}>
          <Input name="origin" required maxLength={80} placeholder="Dubai (DXB)" />
        </Label>
        <Label label="To" error={err('destination')}>
          <Input name="destination" required maxLength={80} placeholder="Frankfurt" />
        </Label>
        <Label label="Ready on" error={err('readyDate')} help="Optional">
          <Input type="date" name="readyDate" />
        </Label>
      </div>
      <Label
        label="Cargo"
        error={err('cargo')}
        help="Pieces, size, weight and what it is, as the customer said it"
      >
        <textarea
          className="m-input"
          name="cargo"
          required
          rows={4}
          maxLength={2000}
          placeholder="3 pallets 120x80x100 cm, total 420 kg, machine spare parts"
        />
      </Label>
      <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
        <Confirm actingAs={actingAs} />
        {state.error ? (
          <span className="m-field-error" role="alert">
            {state.error}
          </span>
        ) : null}
        <Button type="submit" variant="primary" loading={pending}>
          Price it
        </Button>
      </div>
    </form>
  );
}

/** A check-in suggestion's two decisions: put it up for approval, or dismiss it (02 §3.8). */
export function CheckinActions({
  checkinId,
  ready,
  name,
  actingAs,
}: {
  checkinId: string;
  ready: boolean;
  name: string;
  actingAs: string | null;
}) {
  const [review, reviewAction, reviewing] = useActionState(reviewCheckinAction, initial);
  const [dismiss, dismissAction, dismissing] = useActionState(dismissCheckinAction, initial);
  return (
    <div className="m-stack" style={{ gap: 10 }}>
      <div className="m-cluster" style={{ gap: 10, alignItems: 'flex-end' }}>
        <form
          action={reviewAction}
          className="m-cluster"
          style={{ gap: 8 }}
          aria-label={`Check-in for ${name}`}
        >
          <input type="hidden" name="checkinId" value={checkinId} />
          <Confirm actingAs={actingAs} />
          <Button
            type="submit"
            variant="primary"
            loading={reviewing}
            disabled={!ready}
            disabledReason={
              ready ? undefined : 'Add an email address to one of this customer’s contacts first.'
            }
          >
            Put up for approval
          </Button>
        </form>
        <form
          action={dismissAction}
          className="m-cluster"
          style={{ gap: 8, alignItems: 'flex-end' }}
          aria-label={`Dismiss the check-in for ${name}`}
        >
          <input type="hidden" name="checkinId" value={checkinId} />
          <Label label="Why dismiss">
            <Select
              name="reason"
              defaultValue="not_now"
              options={[
                { value: 'not_now', label: 'Not now' },
                { value: 'seasonal', label: 'Seasonal (snooze 60 days)' },
              ]}
            />
          </Label>
          <Confirm actingAs={actingAs} />
          <Button type="submit" variant="ghost" loading={dismissing}>
            Dismiss
          </Button>
        </form>
      </div>
      <Result state={review.error ? review : dismiss} />
    </div>
  );
}
