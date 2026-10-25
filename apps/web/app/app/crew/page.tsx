import type { Metadata } from 'next';
import { PlaceholderScreen } from '../_shell/placeholder';

export const metadata: Metadata = { title: 'Your crew' };

export default function Page() {
  return (
    <PlaceholderScreen
      active="crew"
      title="Your crew"
      text="What each crew member did today, their settings and what they learned from your edits."
    />
  );
}
