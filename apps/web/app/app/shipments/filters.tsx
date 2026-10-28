'use client';

import { Chip, SearchInput, Segmented, Select } from '@marsa/ui/legacy';
import { useRouter } from 'next/navigation';

interface Props {
  modeLinks: Array<{ value: string; label: string; href: string }>;
  mode: string;
  stageOptions: Array<{ value: string; label: string }>;
  customerOptions: Array<{ value: string; label: string }>;
  stage: string;
  customer: string;
  attention: { on: boolean; href: string };
  q: string;
  /** Base query (without the field being changed) for selects and search. */
  hrefFor: { stage: string; customer: string; q: string };
}

/** The desktop filter bar: mode, status, customer, needs attention and free text, all in the URL. */
export function ShipmentFilters(props: Props) {
  const router = useRouter();
  const go = (base: string, key: string, value: string) => {
    const url = new URL(base, window.location.origin);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    router.push(`${url.pathname}${url.search}`);
  };
  return (
    <div className="m-head" style={{ alignItems: 'center' }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Segmented label="Mode" value={props.mode} options={props.modeLinks} />
        <label className="m-sr" htmlFor="filter-stage">
          Status
        </label>
        <Select
          id="filter-stage"
          className="m-select--chip"
          value={props.stage}
          onChange={(e) => go(props.hrefFor.stage, 'stage', e.target.value)}
          placeholder="Status: Any"
          options={props.stageOptions}
        />
        <label className="m-sr" htmlFor="filter-customer">
          Customer
        </label>
        <Select
          id="filter-customer"
          className="m-select--chip"
          value={props.customer}
          onChange={(e) => go(props.hrefFor.customer, 'customer', e.target.value)}
          placeholder="Customer: Any"
          options={props.customerOptions}
        />
        <a
          href={props.attention.href}
          aria-current={props.attention.on ? 'true' : undefined}
          style={{ textDecoration: 'none' }}
        >
          <Chip tone={props.attention.on ? 'accent' : 'muted'} style={{ padding: '8px 12px' }}>
            {props.attention.on ? 'Needs attention ✕' : 'Needs attention'}
          </Chip>
        </a>
      </div>
      <form
        role="search"
        style={{ width: 340, maxWidth: '100%' }}
        onSubmit={(e) => {
          e.preventDefault();
          go(props.hrefFor.q, 'q', String(new FormData(e.currentTarget).get('q') ?? '').trim());
        }}
      >
        <SearchInput
          label="Filter shipments"
          name="q"
          defaultValue={props.q}
          placeholder="Shipment, B/L, container, customer"
        />
      </form>
    </div>
  );
}
