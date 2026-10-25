import type { Metadata } from 'next';
import { PlaceholderScreen } from '../_shell/placeholder';

export const metadata: Metadata = { title: 'Invoices' };

export default function Page() {
  return (
    <PlaceholderScreen
      active="invoices"
      title="Invoices"
      text="Supplier invoices checked line by line, the ones that need your review and the ones ready to post."
    />
  );
}
