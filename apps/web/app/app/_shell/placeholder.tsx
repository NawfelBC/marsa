import { Card, EmptyState, MobileCard, MobileHello, PageHead } from '@marsa/ui/legacy';
import type { ReactNode } from 'react';
import { AppScreen } from './screen';
import type { NavKey } from './nav';

/** A screen that later milestones fill in: the frame, the title and one line on what it will hold. */
export async function PlaceholderScreen({
  active,
  title,
  eyebrow,
  text,
  children,
}: {
  active: NavKey | null;
  title: string;
  eyebrow?: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <AppScreen
      active={active}
      desktop={
        <>
          <PageHead eyebrow={eyebrow} title={title} />
          {children ?? (
            <Card>
              <EmptyState title="Coming soon">{text}</EmptyState>
            </Card>
          )}
        </>
      }
      mobile={{
        title,
        subtitle: eyebrow,
        body: (
          <>
            <MobileHello title={title} />
            {children ?? (
              <MobileCard>
                <EmptyState title="Coming soon">{text}</EmptyState>
              </MobileCard>
            )}
          </>
        ),
      }}
    />
  );
}
