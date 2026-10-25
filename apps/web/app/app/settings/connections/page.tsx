import type { Metadata } from 'next';
import { PlaceholderScreen } from '../../_shell/placeholder';

export const metadata: Metadata = { title: 'Connections' };

export default function Page() {
  return (
    <PlaceholderScreen
      active={null}
      eyebrow="Rules and settings"
      title="Connections"
      text="Your mailboxes, WhatsApp Business, accounting and TMS connections."
    />
  );
}
