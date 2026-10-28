import { parseTraceRef } from '@marsa/core/trace';
import { opsConsoleRepo } from '@marsa/db';
import { Card, DataTable, EmptyState, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { opsContext, param, type SearchParams } from '../_lib/context';
import { shortTrace } from '../_lib/format';

export const metadata: Metadata = { title: 'Search' };

// The header search (07 §4): a trace short code or ULID, a shipment ref, a quote or invoice number, or an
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
      <PageHead
        eyebrow="Marsa operator"
        title="Search"
        sub={q ? `Results for “${q}”` : 'Type something to search.'}
      />
      <Card>
        {hits.length === 0 ? (
          <EmptyState title={q ? 'Nothing found' : 'Search'}>
            Search accepts a reference like MR-7K2Q-9XH4 or a full trace id, a shipment ref, a quote or
            invoice number, or an email address. Short codes look back 30 days.
          </EmptyState>
        ) : (
          <DataTable
            caption="Search results"
            rows={hits}
            rowKey={(h) => h.href}
            columns={[
              { key: 'kind', header: 'Kind', render: (h) => KIND_LABEL[h.kind] },
              { key: 'label', header: 'Match', mono: true, render: (h) => <a href={h.href}>{h.label}</a> },
              { key: 'tenant', header: 'Tenant', render: (h) => h.tenant },
            ]}
          />
        )}
      </Card>
    </>
  );
}
