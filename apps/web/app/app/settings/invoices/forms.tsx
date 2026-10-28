'use client';

import { Button, Chip, Input } from '@marsa/ui/legacy';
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
    <form action={action} className="m-stack" style={{ gap: 12 }}>
      <div className="m-tablewrap" tabIndex={0}>
        <table className="m-table">
          <caption className="m-sr">Charge codes and their accounts</caption>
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
                  <span className="m-stack" style={{ gap: 2 }}>
                    <span className="m-mono">{r.code}</span>
                    <span className="m-meta">{r.name}</span>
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
        <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
          {actingAs ? (
            <label className="m-cluster" style={{ gap: 8, fontSize: 13 }}>
              <input type="checkbox" name="operatorConfirmed" value="true" required />I am changing this as{' '}
              {actingAs}
            </label>
          ) : null}
          {state.error ? (
            <span className="m-field-error" role="alert">
              {state.error}
            </span>
          ) : state.saved !== undefined ? (
            <Chip tone="ok" role="status">
              Saved: {state.saved} code{state.saved === 1 ? '' : 's'} mapped
            </Chip>
          ) : null}
          <Button type="submit" variant="primary" loading={pending}>
            Save
          </Button>
        </div>
      ) : null}
    </form>
  );
}
