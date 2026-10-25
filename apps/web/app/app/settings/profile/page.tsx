import type { Metadata } from 'next';
import { PlaceholderScreen } from '../../_shell/placeholder';

export const metadata: Metadata = { title: 'Your profile' };

export default function Page() {
  return (
    <PlaceholderScreen
      active={null}
      eyebrow="Rules and settings"
      title="Your profile"
      text="Your name, title, WhatsApp number and how you sign drafts."
    />
  );
}
