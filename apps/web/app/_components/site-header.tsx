import { Logo, ThemeToggle } from '@marsa/ui';
import { Menu } from 'lucide-react';
import { appHref } from '@/lib/site-links';
import { requestTheme } from '@/lib/theme';
import { MenuCloser } from './menu-closer';

const SECTIONS: Array<[string, string]> = [
  ['work', 'What it does'],
  ['crew', 'The crew'],
  ['how', 'How it works'],
  ['packages', 'Packages'],
  ['security', 'Security'],
];

/**
 * The marketing site's header (design/screens/Landing), on the landing page and the legal pages. It stays
 * pinned while the page scrolls (clear over the hero at rest). On a phone the section links move into a
 * menu (not in the design, which drops them), so every anchor stays reachable.
 */
export async function SiteHeader({ onLanding }: { onLanding: boolean }) {
  const theme = await requestTheme();
  const base = onLanding ? '' : '/';
  const signIn = appHref('/login');
  const links = SECTIONS.map(([id, label]) => (
    <a key={id} className="site-navlink" href={`${base}#${id}`}>
      {label}
    </a>
  ));
  return (
    <header className="site-head">
      <div className="site-wrap site-head-row">
        <a className="site-brand" href={onLanding ? '#top' : '/'}>
          <Logo size={20} />
        </a>
        <nav aria-label="Main" className="site-nav">
          {links}
        </nav>
        <div className="site-head-actions">
          <ThemeToggle initial={theme} />
          <a className="btn btn-sm site-signin" href={signIn}>
            Sign in
          </a>
          <a className="btn btn-primary btn-sm" href={`${base}#visit`}>
            Book a visit
          </a>
          <details className="site-menu">
            <summary className="icon-btn" aria-label="Menu">
              <Menu size={18} strokeWidth={1.8} aria-hidden />
            </summary>
            <nav aria-label="Menu" className="site-menu-list">
              {links}
              <a className="site-navlink" href={signIn}>
                Sign in
              </a>
            </nav>
          </details>
          <MenuCloser />
        </div>
      </div>
    </header>
  );
}
