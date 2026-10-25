import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isRoleInPackage } from '@marsa/core/crew';
import { shellData } from '../_shell/data';
import { PlaceholderScreen } from '../_shell/placeholder';

export const metadata: Metadata = { title: 'Quotes' };

export default async function QuotesPage() {
  const { tenant } = await shellData();
  // Quotes are part of the Growth package (Pricing Officer); hidden from the nav otherwise (02 §2.3).
  if (!isRoleInPackage('pricing_officer', tenant.package)) notFound();
  return (
    <PlaceholderScreen
      active="quotes"
      title="Quotes"
      text="Every quote request, the drafts waiting for approval, what was sent, won and lost."
    />
  );
}
