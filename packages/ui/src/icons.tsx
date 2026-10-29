import type { CrewIcon as CrewIconName, CrewRoleKey } from '@marsa/core/crew';
import { CREW } from '@marsa/core/crew';
import type { ReactNode } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Briefcase,
  CalendarClock,
  DollarSign,
  FileText,
  Inbox,
  MessageCircle,
  Receipt,
  Repeat,
  Send,
  Table,
  Tag,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';

export type { LucideIcon } from 'lucide-react';
export {
  ArrowLeftRight,
  Bell,
  BookOpen,
  Briefcase,
  CalendarClock,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Clock,
  Copy,
  DollarSign,
  Download,
  Ellipsis,
  ExternalLink,
  FileText,
  House,
  Inbox,
  Info,
  Lightbulb,
  LogOut,
  Mail,
  MessageCircle,
  Package,
  Plus,
  Receipt,
  Repeat,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Table,
  Tag,
  TrendingUp,
  TriangleAlert,
  Upload,
  Users,
  X,
} from 'lucide-react';

/** Stroke width used everywhere to match the mockups (08-design-system §5). */
export const ICON_STROKE = 1.8;

const CREW_ICONS: Record<CrewIconName, LucideIcon> = {
  Inbox,
  FileText,
  Send,
  Receipt,
  Briefcase,
  Tag,
  ArrowLeftRight,
  Repeat,
  MessageCircle,
  DollarSign,
  CalendarClock,
  Table,
  BookOpen,
};

/** The one icon of a crew role, used consistently in rows, crew pages, activity and approvals. */
export function CrewIcon({ role, size = 18, ...props }: { role: CrewRoleKey } & LucideProps) {
  const Icon = CREW_ICONS[CREW[role].icon];
  return <Icon size={size} strokeWidth={ICON_STROKE} aria-hidden="true" {...props} />;
}

/** Renders a lucide icon with the kit's stroke width, hidden from assistive technology. */
export function Icon({ icon: Glyph, size = 18, ...props }: { icon: LucideIcon } & LucideProps) {
  return <Glyph size={size} strokeWidth={ICON_STROKE} aria-hidden="true" {...props} />;
}

const MODE_PATHS: Record<'ship' | 'plane' | 'truck', ReactNode> = {
  ship: (
    <>
      <path d="M3 14h18l-2.5 5.5h-13z" />
      <path d="M6 14V9.5h8.5L17.5 14" />
      <path d="M9 9.5V6.5h3" />
    </>
  ),
  plane: (
    <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
  ),
  truck: (
    <>
      <path d="M2 6h12v10H2z" />
      <path d="M14 9.5h4.5L22 13v3h-8" />
      <circle cx="6" cy="17.5" r="1.8" />
      <circle cx="17.5" cy="17.5" r="1.8" />
    </>
  ),
};

/** The ship, plane or truck on a route line (the design's own glyphs, drawn at 14 px). */
export function ModeGlyph({ glyph, size = 14 }: { glyph: 'ship' | 'plane' | 'truck'; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {MODE_PATHS[glyph]}
    </svg>
  );
}
