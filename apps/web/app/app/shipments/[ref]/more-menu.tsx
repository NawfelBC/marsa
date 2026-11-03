'use client';

import { MenuLink, MoreMenu } from '@marsa/ui';
import { NotebookPen } from 'lucide-react';

/** The shipment's other actions (design/screens/ShipmentDetail "More actions"). */
export function ShipmentMoreMenu({ activityHref }: { activityHref: string }) {
  return (
    <MoreMenu>
      <MenuLink href={activityHref} icon={<NotebookPen size={15} strokeWidth={1.8} aria-hidden />}>
        All activity and notes
      </MenuLink>
    </MoreMenu>
  );
}
