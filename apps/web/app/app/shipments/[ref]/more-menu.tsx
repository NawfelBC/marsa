'use client';

import { IconButton, Menu, MenuLink } from '@marsa/ui';
import { MoreHorizontal, NotebookPen } from 'lucide-react';

/** The shipment's other actions (design/screens/ShipmentDetail "More actions"). */
export function ShipmentMoreMenu({ activityHref }: { activityHref: string }) {
  return (
    <Menu
      label="More actions"
      align="end"
      trigger={(props) => (
        <IconButton
          label="More actions"
          icon={<MoreHorizontal size={16} strokeWidth={1.8} aria-hidden />}
          className="btn btn-secondary icon-only"
          {...props}
        />
      )}
    >
      <MenuLink href={activityHref} icon={<NotebookPen size={15} strokeWidth={1.8} aria-hidden />}>
        All activity and notes
      </MenuLink>
    </Menu>
  );
}
