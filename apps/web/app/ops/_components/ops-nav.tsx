'use client';

import { SideNav } from '@marsa/ui';
import {
  Building2,
  ChartLine,
  Cpu,
  LayoutDashboard,
  ListChecks,
  Play,
  Search,
  SquareCheck,
  TextAlignStart,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { usePathname } from 'next/navigation';

// The console's sections (design/screens/Ops). Requests stands where the design shows Traces: a trace has
// no list of its own, and the requests lead to them. The demo outbox and WhatsApp simulator sit under Demo.
const SECTIONS: Array<{ href: string; label: string; icon: LucideIcon; exact?: boolean; also?: string[] }> = [
  { href: '/ops', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/ops/tenants', label: 'Tenants', icon: Building2 },
  { href: '/ops/ai-calls', label: 'AI calls', icon: Cpu },
  { href: '/ops/requests', label: 'Requests', icon: TextAlignStart, also: ['/ops/traces'] },
  { href: '/ops/jobs', label: 'Jobs', icon: ListChecks },
  { href: '/ops/errors', label: 'Errors', icon: TriangleAlert },
  { href: '/ops/evals', label: 'Evals', icon: SquareCheck },
  { href: '/ops/quality', label: 'Quality', icon: ChartLine },
  { href: '/ops/audit', label: 'Audit', icon: Search },
  { href: '/ops/demo', label: 'Demo', icon: Play },
];

const under = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

export function OpsNav({ tenantCount }: { tenantCount: number }) {
  const pathname = usePathname();
  return (
    <SideNav
      label="Operator console"
      items={SECTIONS.map((s) => {
        const Icon = s.icon;
        return {
          key: s.href,
          label: s.label,
          href: s.href,
          icon: <Icon size={16} strokeWidth={1.7} aria-hidden />,
          active: s.exact
            ? pathname === s.href
            : under(pathname, s.href) || (s.also ?? []).some((a) => under(pathname, a)),
          note: s.href === '/ops/tenants' && tenantCount > 0 ? String(tenantCount) : undefined,
        };
      })}
    />
  );
}
