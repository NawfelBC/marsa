import { parseTraceRef } from '@marsa/core/trace';
import { opsConsoleRepo } from '@marsa/db';
import { DataTable, EmptyState, Panel, SearchField } from '@marsa/ui';
import { Search } from 'lucide-react';
import { OpsHead } from '../_components/ops-head';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { opsContext, param, type SearchParams } from '../_lib/context';
import { shortTrace } from '../_lib/format';

export const metadata: Metadata = { title: 'Search' };

// The header search (07 §4; no design of its own, the console's list pattern): a trace short code or ULID, a shipment ref, a quote or invoice number, or an
// email address. One match jumps straight to its page.

const KIND_LABEL = {
  shipment: 'Shipment',
  quote: 'Quote',
  supplier_invoice: 'Supplier invoice',
  customer_invoice: 'Customer invoice',
  message: 'Email',
  user: 'User',
  trace: 'Trace',
} as const;

type Hit = { kind: keyof typeof KIND_LABEL; label: string; tenant: string; href: string };

export default async function OpsSearch({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, now, tenants } = await opsContext();
  const q = param(sp, 'q') ?? '';
  const tenantName = (id: string | null) => tenants.find((t) => t.id === id)?.name ?? 'System';
  let hits: Hit[] = [];
  const ref = q ? parseTraceRef(q) : null;
  if (ref?.kind === 'ulid') redirect(`/ops/traces/${ref.value}`);
  if (ref?.kind === 'suffix') {
    const traces = await opsConsoleRepo.tracesBySuffix(op, ref.value, now);
    if (traces.length === 1) redirect(`/ops/traces/${traces[0]}`);
    hits = traces.map((t) => ({
      kind: 'trace',
      label: `${shortTrace(t)} (${t})`,
      tenant: '',
      href: `/ops/traces/${t}`,
    }));
  } else if (q) {
    const objects = await opsConsoleRepo.searchObjects(op, q);
    hits = objects.map((o) => ({
      kind: o.kind,
      label: o.label,
      tenant: tenantName(o.tenantId),
      href:
        o.kind === 'user'
          ? o.tenantId
            ? `/ops/tenants/${o.tenantId}`
            : '/ops/tenants'
          : `/ops/audit?tenant=${o.tenantId}&subjectType=${o.kind}&subjectId=${o.id}`,
    }));
    if (hits.length === 1) redirect(hits[0]!.href);
  }
  return (
    <>
      <OpsHead title="Search" meta={q ? `Results for “${q}”` : 'Type something to search.'} />
      <form method="get" role="search" aria-label="Search again" className="ops-search wide">
        <SearchField
          label="Search the console"
          name="q"
          defaultValue={q}
          placeholder="Trace, ref, quote, email"
        />
      </form>
      <Panel padded={hits.length === 0}>
        {hits.length === 0 ? (
          <EmptyState icon={<Search size={18} aria-hidden />} title={q ? 'Nothing found' : 'Search'}>
            Search accepts a reference like MR-7K2Q-9XH4 or a full trace id, a shipment ref, a quote or
            invoice number, or an email address. Short codes look back 30 days.
          </EmptyState>
        ) : (
          <DataTable
            caption="Search results"
            rows={hits}
            rowKey={(h) => h.href}
            rowHref={(h) => h.href}
            columns={[
              { key: 'label', header: 'Match', mono: true, strong: true, render: (h) => h.label },
              { key: 'kind', header: 'Kind', render: (h) => KIND_LABEL[h.kind] },
              { key: 'tenant', header: 'Tenant', render: (h) => h.tenant },
            ]}
          />
        )}
      </Panel>
    </>
  );
}
