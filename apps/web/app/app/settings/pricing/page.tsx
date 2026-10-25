import type { Metadata } from 'next';
import { PlaceholderScreen } from '../../_shell/placeholder';

export const metadata: Metadata = { title: 'Pricing and margins' };

export default function Page() {
  return (
    <PlaceholderScreen
      active={null}
      eyebrow="Rules and settings"
      title="Pricing and margins"
      text="Default markup, minimum margin, rounding and customer-specific rules."
    />
  );
}
