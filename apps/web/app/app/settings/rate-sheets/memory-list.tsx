'use client';

import { Badge, Button, DataTable, InputWithSuffix, Label, MobileList, StatusDot, Switch } from '@marsa/ui';
import { startTransition, useActionState, useRef, useState } from 'react';
import {
  confirmObservationsAction,
  dismissObservationsAction,
  saveRateMemorySettingsAction,
  type MemoryState,
} from './memory-actions';

// Rates › Rate memory (M14): the prices read from past emails, each with the email it came from. A table
// on a desktop and cards on a phone; ticked rows are confirmed together. Plain data in, nothing computed.

export interface MemoryRow {
  id: string;
  lane: string;
  laneCodes: string;
  mode: string;
  price: string;
  kind: 'Sold' | 'Bought';
  party: string;
  date: string;
  validity: string;
  sourceHref: string;
  sourceLabel: string;
  status: 'observed' | 'confirmed' | 'dismissed';
  /** Below "accepted": shown, never used for pricing (06 §8.3). */
  low: boolean;
}

const STATUS = {
  observed: { tone: 'info', label: 'Observed' },
  confirmed: { tone: 'ok', label: 'Confirmed' },
  dismissed: { tone: 'muted', label: 'Dismissed' },
} as const;

function Status({ row }: { row: MemoryRow }) {
  const s = STATUS[row.status];
  return (
    <span className="rm-status">
      <StatusDot tone={s.tone}>{s.label}</StatusDot>
      {row.low && row.status === 'observed' ? <Badge tone="warn">Low confidence</Badge> : null}
    </span>
  );
}

export function MemoryList({
  rows,
  canEdit,
  actingAs,
}: {
  rows: MemoryRow[];
  canEdit: boolean;
  actingAs: string | null;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [confirmState, confirm, confirming] = useActionState<MemoryState, FormData>(
    confirmObservationsAction,
    {
      error: null,
    },
  );
  const [dismissState, dismiss, dismissing] = useActionState<MemoryState, FormData>(
    dismissObservationsAction,
    {
      error: null,
    },
  );
  const open = (r: MemoryRow) => canEdit && r.status === 'observed';
  // A sold price is what was charged, margin included: it is never confirmed into a rate (B202).
  const confirmable = (r: MemoryRow) => open(r) && r.kind === 'Bought';
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
  const tick = (r: MemoryRow) =>
    confirmable(r) ? (
      <input
        type="checkbox"
        name="id"
        value={r.id}
        checked={picked.includes(r.id)}
        onChange={(e) => toggle(r.id, e.target.checked)}
        aria-label={`Select ${r.lane} ${r.price}`}
      />
    ) : (
      // A sold price is context only, never confirmed into a rate: no tick, but the column keeps its place.
      <span
        className="rm-tick-none"
        title={r.kind === 'Sold' ? 'A quote you sent: context only' : undefined}
        aria-hidden="true"
      >
        –
      </span>
    );
  // One row's button sends that row alone (and the operator's tick, when acting for someone).
  const formRef = useRef<HTMLFormElement>(null);
  const one = (action: (data: FormData) => void, id: string) => {
    const data = new FormData();
    data.set('one', id);
    const tick = formRef.current?.querySelector<HTMLInputElement>('input[name="operatorConfirmed"]');
    if (tick?.checked) data.set('operatorConfirmed', 'true');
    startTransition(() => action(data));
  };
  const rowActions = (r: MemoryRow) =>
    open(r) ? (
      <span className="rm-actions">
        {confirmable(r) ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={confirming}
            onClick={() => one(confirm, r.id)}
          >
            Confirm
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          loading={dismissing}
          onClick={() => one(dismiss, r.id)}
        >
          Dismiss
        </Button>
      </span>
    ) : null;
  const message = confirmState.error ?? dismissState.error;
  const done = confirmState.done ?? dismissState.done;
  return (
    <form ref={formRef} action={confirm} className="rm-form">
      {actingAs ? (
        <label className="check">
          <input type="checkbox" name="operatorConfirmed" value="true" required />
          <span>I am deciding as {actingAs}</span>
        </label>
      ) : null}
      {message ? (
        <p className="ap-err" role="alert">
          {message}
        </p>
      ) : null}
      {done ? (
        <p className="meta" role="status">
          {done}
        </p>
      ) : null}
      {canEdit ? (
        <div className="rm-bulk">
          <Button type="submit" size="sm" disabled={picked.length === 0} loading={confirming}>
            {picked.length > 0 ? `Confirm ${picked.length} selected` : 'Confirm selected'}
          </Button>
          <span className="meta">
            A confirmed rate is added to the sheet “Rate memory (confirmed)” and priced like any rate.
          </span>
        </div>
      ) : null}
      <div className="only-desktop">
        <div className="panel">
          <DataTable
            caption="Rate memory"
            className="rm-table"
            density="compact"
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              ...(canEdit
                ? [{ key: 'pick', header: <span className="sr-only">Select</span>, render: tick }]
                : []),
              {
                key: 'lane',
                header: 'Lane',
                strong: true,
                render: (r) => (
                  <span className="rm-lane">
                    {r.lane}
                    <span className="meta">
                      <span className="mono">{r.laneCodes}</span> · {r.mode}
                    </span>
                  </span>
                ),
              },
              {
                key: 'price',
                header: 'Price',
                align: 'right',
                render: (r) => (
                  <span className="rm-lane">
                    {r.price}
                    <span className="meta">{r.kind}</span>
                  </span>
                ),
              },
              {
                key: 'party',
                // The partner (bought) or customer (sold), as the price's kind says. A short header: the
                // column's width is the header's when it can't wrap, and the table must fit at 1440.
                header: 'Company',
                wrap: true,
                render: (r) => <span className="rm-party">{r.party}</span>,
              },
              {
                key: 'date',
                header: 'Seen · validity',
                render: (r) => (
                  <span className="rm-lane">
                    {r.date}
                    <span className="meta">{r.validity}</span>
                  </span>
                ),
              },
              {
                key: 'source',
                header: 'Source · status',
                render: (r) => (
                  <span className="rm-lane">
                    <a className="lnk" href={r.sourceHref}>
                      {r.sourceLabel}
                    </a>
                    <Status row={r} />
                  </span>
                ),
              },
              ...(canEdit
                ? [{ key: 'act', header: <span className="sr-only">Actions</span>, render: rowActions }]
                : []),
            ]}
          />
        </div>
      </div>
      <div className="only-mobile">
        <MobileList label="Rate memory">
          {rows.map((r) => (
            <div key={r.id} className="rm-card" role="listitem">
              <div className="rm-card-head">
                {canEdit ? <span className="rm-card-tick">{tick(r)}</span> : null}
                <div className="rm-card-main">
                  <span className="item-title">{r.lane}</span>
                  <span className="rm-card-price num">{r.price}</span>
                  <span className="meta">
                    {r.kind} · {r.mode} · {r.party}
                  </span>
                  <span className="meta">
                    {r.date} · {r.validity}
                  </span>
                  <Status row={r} />
                </div>
              </div>
              <div className="rm-card-foot">
                <a className="lnk" href={r.sourceHref}>
                  {r.sourceLabel}
                </a>
                {rowActions(r)}
              </div>
            </div>
          ))}
        </MobileList>
      </div>
    </form>
  );
}

/** Rate memory's three settings (`pricing.rateMemory`), at the foot of the tab. */
export function RateMemorySettings({
  values,
  canEdit,
  actingAs,
}: {
  values: { enabled: boolean; backfillDays: number; maxAgeDays: number };
  canEdit: boolean;
  actingAs: string | null;
}) {
  const [state, save, saving] = useActionState<MemoryState, FormData>(saveRateMemorySettingsAction, {
    error: null,
  });
  return (
    <form action={save} className="rm-settings panel pad" aria-label="Rate memory settings">
      {actingAs ? (
        <label className="check">
          <input type="checkbox" name="operatorConfirmed" value="true" required />
          <span>I am changing this as {actingAs}</span>
        </label>
      ) : null}
      <Switch
        name="enabled"
        label="Use rate memory for quotes"
        showLabel
        defaultChecked={values.enabled}
        disabled={!canEdit}
      />
      <Label label="Past emails to read" help="How far an import reads back (1 to 365 days)">
        <InputWithSuffix
          name="backfillDays"
          suffix="days"
          defaultValue={String(values.backfillDays)}
          inputMode="numeric"
          disabled={!canEdit}
        />
      </Label>
      <Label label="Oldest price used" help="A remembered price older than this is not used (1 to 365 days)">
        <InputWithSuffix
          name="maxAgeDays"
          suffix="days"
          defaultValue={String(values.maxAgeDays)}
          inputMode="numeric"
          disabled={!canEdit}
        />
      </Label>
      {canEdit ? (
        <Button type="submit" size="sm" variant="secondary" loading={saving}>
          Save
        </Button>
      ) : null}
      {state.error ? (
        <p className="ap-err" role="alert">
          {state.error}
        </p>
      ) : state.done ? (
        <p className="meta" role="status">
          {state.done}
        </p>
      ) : null}
    </form>
  );
}
