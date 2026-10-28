import type { CrewIcon as CrewIconName, CrewRoleKey } from '@marsa/core/crew';
import { CREW } from '@marsa/core/crew';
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
