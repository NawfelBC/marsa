import type { Metadata } from 'next';
import { PlaceholderScreen } from '../_shell/placeholder';

export const metadata: Metadata = { title: 'Reports' };

export default function Page() {
  return (
    <PlaceholderScreen
      active="reports"
      title="Reports"
      text="Weekly results and the time your crew saved, compared with before Marsa."
    />
  );
}
