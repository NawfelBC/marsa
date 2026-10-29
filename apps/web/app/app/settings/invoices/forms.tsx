'use client';

import { Badge, Button, Input } from '@marsa/ui';
import { useActionState } from 'react';
import { saveMappingsAction, type MappingState } from './actions';

export interface MappingRow {
  code: string;
  name: string;
  vat: string;
  accountCode: string;
  taxCode: string;
}

/** One form for the whole table: each code's account and tax code, saved together. */
export function MappingForm({
  rows,
  canEdit,
  actingAs,
}: {
  rows: MappingRow[];
  canEdit: boolean;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState<MappingState, FormData>(saveMappingsAction, {
    error: null,
  });
  return (
    <form action={action} className="set-form" aria-label="Account mapping">
      <div className="panel tbl-wrap" tabIndex={0} role="group" aria-label="Charge codes">
        <table className="tbl set-map">
          <caption className="sr-only">Charge codes and their accounts</caption>
          <thead>
            <tr>
              <th scope="col">Charge code</th>
              <th scope="col">VAT</th>
              <th scope="col">Account</th>
              <th scope="col">Tax code</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code}>
                <td>
                  <span className="set-code">
                    <span className="mono">{r.code}</span>
                    <span className="meta">{r.name}</span>
                  </span>
                </td>
                <td>{r.vat}</td>
                <td>
                  <Input
                    name={`account:${r.code}`}
                    defaultValue={r.accountCode}
                    aria-label={`Account for ${r.code}`}
                    placeholder="e.g. 5100"
                    disabled={!canEdit}
                    maxLength={60}
                  />
                </td>
                <td>
                  <Input
                    name={`tax:${r.code}`}
                    defaultValue={r.taxCode}
                    aria-label={`Tax code for ${r.code}`}
                    placeholder="optional"
                    disabled={!canEdit}
                    maxLength={60}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit ? (
        <div className="set-row-actions set-after">
          {actingAs ? (
            <label className="set-as">
              <input type="checkbox" name="operatorConfirmed" value="true" required />I am changing this as{' '}
              {actingAs}
            </label>
          ) : null}
          {state.error ? (
            <span className="err" role="alert">
              {state.error}
            </span>
          ) : state.saved !== undefined ? (
            <span role="status">
              <Badge tone="ok">
                Saved: {state.saved} code{state.saved === 1 ? '' : 's'} mapped
              </Badge>
            </span>
          ) : null}
          <Button type="submit" variant="secondary" loading={pending}>
            Save the accounts
          </Button>
        </div>
      ) : null}
    </form>
  );
}
