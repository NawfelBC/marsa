import type { Metadata } from 'next';
import { PlaceholderScreen } from '../../_shell/placeholder';

export const metadata: Metadata = { title: 'Owner’s WhatsApp brief' };

export default function Page() {
  return (
    <PlaceholderScreen
      active={null}
      eyebrow="Rules and settings"
      title="Owner’s WhatsApp brief"
      text="When the morning brief goes out, to whom, and a preview of today’s."
    />
  );
}
