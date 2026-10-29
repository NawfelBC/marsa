import { opsConsoleRepo } from '@marsa/db';
import { Breadcrumbs } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { opsContext } from '../../_lib/context';
import { ErrorGroupPanel } from '../_components/group-panel';

export const metadata: Metadata = { title: 'Error' };

// One error group on its own address (07 §4.5): the panel the Errors list opens in place, for links from
// the Overview, traces and alerts.
export default async function ErrorGroupPage({ params }: { params: Promise<{ fingerprint: string }> }) {
  const { fingerprint } = await params;
  if (!/^[\w-]{1,128}$/.test(fingerprint)) notFound();
  const { op, now } = await opsContext();
  const groups = await opsConsoleRepo.listErrorGroups(op, { now, limit: 500 });
  const group = groups.find((g) => g.fingerprint === fingerprint);
  if (!group) notFound();
  return (
    <>
      <Breadcrumbs
        items={[{ label: 'Errors', href: `/ops/errors?status=${group.status}` }, { label: 'Group' }]}
      />
      <ErrorGroupPanel op={op} group={group} now={now} level="h1" />
    </>
  );
}
