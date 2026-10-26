'use client';

import { usePathname } from 'next/navigation';

// The console's sections; the current one is highlighted. Scrolls sideways on a phone.
const SECTIONS = [
  { href: '/ops', label: 'Overview', exact: true },
  { href: '/ops/ai-calls', label: 'AI calls' },
  { href: '/ops/jobs', label: 'Jobs' },
  { href: '/ops/errors', label: 'Errors' },
  { href: '/ops/audit', label: 'Audit' },
  { href: '/ops/requests', label: 'Requests' },
  { href: '/ops/quality', label: 'Quality' },
  { href: '/ops/evals', label: 'Evals' },
  { href: '/ops/tenants', label: 'Tenants' },
  { href: '/ops/demo', label: 'Demo', exact: true },
  { href: '/ops/demo/outbox', label: 'Demo outbox' },
  { href: '/ops/demo/whatsapp', label: 'WhatsApp' },
];

export function OpsNav() {
  const pathname = usePathname();
  return (
    <nav className="m-pillnav m-opsnav" aria-label="Operator">
      {SECTIONS.map((s) => {
        const on = s.exact ? pathname === s.href : pathname === s.href || pathname.startsWith(`${s.href}/`);
        return (
          <a
            key={s.href}
            className={on ? 'm-pill is-on' : 'm-pill'}
            href={s.href}
            aria-current={on ? 'page' : undefined}
          >
            {s.label}
          </a>
        );
      })}
    </nav>
  );
}
