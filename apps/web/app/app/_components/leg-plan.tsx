'use client';

import type { LegPlan, Leg } from '@marsa/core/freight';
import { Button, Checkbox, StatusDot } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { replanAction, type ProcurementState } from '../quotes/[id]/procurement-actions';

// The leg plan of a rate request (M15, B260): which legs are priced and who prices each, shown before any
// request goes out, and changeable while the batch waits for approval.

export interface LegRow {
  key: string;
  label: string;
  who: string;
}

const initial: ProcurementState = { error: null };

const LEG_NAMES: Record<Leg, string> = {
  origin: 'Origin pickup and export customs',
  main: 'Main freight',
  destination_clearance: 'Destination customs clearance',
  destination_delivery: 'Destination delivery',
};

export function LegPlanPanel({
  planText,
  rows,
  edit,
}: {
  planText: string;
  rows: LegRow[];
  /** Set while the batch waits: the plan can change. */
  edit: {
    quoteId: string;
    plan: LegPlan;
    /** Legs the company has its own price for, and that price in words. */
    ownTariff: Partial<Record<Leg, string>>;
    actingAs: string | null;
  } | null;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(replanAction, initial);
  const priced = new Set(edit?.plan.legs.flatMap((l) => l.covers) ?? []);
  const own = new Set(
    edit?.plan.legs.filter((l) => l.source === 'own_tariff').flatMap((l) => l.covers) ?? [],
  );
  return (
    <section className="panel pad stack" style={{ gap: 8 }} aria-label="Leg plan">
      <strong>{planText}</strong>
      <ul className="plain-list stack" style={{ gap: 4, margin: 0 }}>
        {rows.map((r) => (
          <li key={r.key} className="cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
            <span>{r.label}</span>
            <span className="meta">{r.who}</span>
          </li>
        ))}
      </ul>
      {edit ? (
        open ? (
          <form action={action} className="stack" style={{ gap: 8 }}>
            <input type="hidden" name="quoteId" value={edit.quoteId} />
            <fieldset className="ap-fieldset">
              <legend className="flbl">Legs to price</legend>
              {(Object.keys(LEG_NAMES) as Leg[]).map((leg) => (
                <div key={leg} className="stack" style={{ gap: 2 }}>
                  <Checkbox name="legs" value={leg} label={LEG_NAMES[leg]} defaultChecked={priced.has(leg)} />
                  {edit.ownTariff[leg] ? (
                    <Checkbox
                      name="ownTariff"
                      value={leg}
                      label={`From our own tariff (${edit.ownTariff[leg]})`}
                      defaultChecked={own.has(leg)}
                    />
                  ) : null}
                </div>
              ))}
            </fieldset>
            <Checkbox
              name="bundled"
              label="All-in from one agent: one request for the freight and the legs abroad"
              defaultChecked={edit.plan.bundled}
            />
            {edit.actingAs ? (
              <label className="check">
                <input type="checkbox" name="operatorConfirmed" value="true" required />I am doing this as{' '}
                {edit.actingAs}
              </label>
            ) : null}
            <div className="cluster" style={{ gap: 8 }}>
              <Button type="submit" variant="primary" loading={pending} disabled={state.done !== undefined}>
                Draft the requests again
              </Button>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
            {state.done ? (
              <span role="status">
                <StatusDot tone="ok">{state.done}</StatusDot>
              </span>
            ) : null}
            {state.error ? (
              <span className="ap-err" role="alert">
                {state.error}
              </span>
            ) : null}
          </form>
        ) : (
          <div>
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              Change the plan
            </Button>
          </div>
        )
      ) : null}
    </section>
  );
}
