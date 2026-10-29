import { Button } from '@marsa/ui';
import { Compass } from 'lucide-react';
import { StatePage } from './_components/state-page';

export default function NotFound() {
  return (
    <StatePage
      icon={<Compass size={18} aria-hidden />}
      title="This page doesn't exist"
      actions={
        <Button variant="secondary" size="sm" href="/">
          Go to the home page
        </Button>
      }
    >
      The link may be old, or you may not have access to it.
    </StatePage>
  );
}
