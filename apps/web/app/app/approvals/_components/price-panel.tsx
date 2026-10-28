'use client';

import { Segmented } from '@marsa/ui';
import { useState } from 'react';

// A quote's price, one option at a time (design/screens/Approvals "Price", PhoneApproval): the option
// switch, its cost lines, cost, margin and the price to the customer. Every figure arrives formatted from
// the server; nothing is computed here.

export interface PriceOption {
  id: string;
  /** "Option A · direct, 1 day". */
  label: string;
  /** The phone's shorter label: "A · Direct, 1 day". */
  short: string;
  lines: Array<{ label: string; basis: string; amount: string }>;
  cost: string;
  margin: string;
  marginBasis: string;
  total: string;
  /** The phone's one line under the price: "Cost 5,870 · margin 822 (14%) · rate sheet Oct v3". */
  summary: string;
}

export function PricePanel({
  options,
  currency,
  initial,
  recommended,
  source,
  variant,
}: {
  options: PriceOption[];
  currency: string;
  initial: string;
  /** The option the crew recommends, and why ("Recommended · customer usually picks cheapest"). */
  recommended?: { id: string; note: string };
  /** Where the rates came from, and the other options' prices. */
  source: string;
  variant: 'desktop' | 'mobile';
}) {
  const [chosen, setChosen] = useState(initial);
  // The switch only shows an option; the quote sends every option to the customer.
  const note = recommended ? (
    <span className="meta c-accent">
      {chosen === recommended.id
        ? recommended.note
        : `${options.find((o) => o.id === recommended.id)?.label ?? 'Another option'} is recommended`}
    </span>
  ) : null;
  const switcher =
    options.length > 1 ? (
      <Segmented
        label="Show option"
        fullWidth={variant === 'mobile'}
        value={chosen}
        onChange={setChosen}
        options={options.map((o) => ({ value: o.id, label: variant === 'mobile' ? o.short : o.label }))}
      />
    ) : null;
  const tables = options.map((o) => (
    <div key={o.id} hidden={o.id !== chosen} className="panel tbl-wrap">
      <table className="tbl compact">
        <caption className="sr-only">{`Price breakdown, ${o.label}`}</caption>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">Basis</th>
            <th scope="col" className="r">
              {currency}
            </th>
          </tr>
        </thead>
        <tbody>
          {o.lines.map((l) => (
            <tr key={l.label}>
              <td className="strong">{l.label}</td>
              <td className="num">{l.basis}</td>
              <td className="r num">{l.amount}</td>
            </tr>
          ))}
          <tr>
            <td className="muted">Cost</td>
            <td />
            <td className="r num muted">{o.cost}</td>
          </tr>
          <tr>
            <td className="muted">Margin</td>
            <td className="num muted">{o.marginBasis}</td>
            <td className="r num muted">{o.margin}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td>Price to customer</td>
            <td />
            <td className="r num price-total">{o.total}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  ));

  if (variant === 'mobile') {
    const o = options.find((x) => x.id === chosen) ?? options[0]!;
    return (
      <section className="group price-card" aria-label="Price breakdown">
        {switcher}
        {note}
        <details className="price-details">
          <summary className="price-big">
            <span className="num">{`${currency} ${o.total}`}</span>
            <span className="lnk">Breakdown</span>
          </summary>
          {tables}
        </details>
        <span className="meta num">{o.summary}</span>
      </section>
    );
  }
  return (
    <section className="sec" aria-label="Price breakdown">
      <div className="sec-head">
        <h3 className="h2">Price</h3>
        {switcher}
      </div>
      {note}
      {tables}
      {source ? <span className="meta">{source}</span> : null}
    </section>
  );
}
