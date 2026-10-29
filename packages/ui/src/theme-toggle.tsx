'use client';

import { THEME_COLOR, THEME_COOKIE, type Theme } from '@marsa/core/enums';
import { Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { cx } from './cx';

const YEAR = 60 * 60 * 24 * 365;

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

function current(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/**
 * Switches the whole page at once: tokens, form controls, the browser bar and, unless `persist` is false,
 * the cookie the server reads (the Outlook pane keeps its choice locally instead).
 */
export function applyTheme(theme: Theme, { persist = true }: { persist?: boolean } = {}): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  if (persist) document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${YEAR}; samesite=lax`;
}

/** The page's theme, kept in sync with every toggle on the page. `initial` is the server's value. */
export function useTheme(initial?: Theme): Theme | undefined {
  return useSyncExternalStore(subscribe, current, () => initial);
}

export interface ThemeToggleProps {
  /** The theme the server rendered, so the first render already has the right label. */
  initial?: Theme;
  /** Called after the page has switched, e.g. to save the choice to the profile. */
  onChange?: (theme: Theme) => void;
  /** `icon`: sun/moon button (sidebars, headers). `segmented`: "Light / Dark" (phone More and Settings). */
  variant?: 'icon' | 'segmented';
  /** False: no cookie is written (the Outlook pane remembers the choice itself, in `onChange`). */
  persist?: boolean;
  className?: string;
}

/** The light/dark switch (design/IMPLEMENTATION.md §6). No reload: the change is applied in place. */
export function ThemeToggle({
  initial,
  onChange,
  variant = 'icon',
  persist = true,
  className,
}: ThemeToggleProps) {
  const theme = useTheme(initial);
  const choose = (next: Theme) => {
    if (next === current()) return;
    applyTheme(next, { persist });
    onChange?.(next);
  };

  if (variant === 'segmented') {
    return (
      <div
        role="radiogroup"
        aria-label="Appearance"
        className={cx('seg theme-seg', className)}
        onKeyDown={(e) => {
          // A radio group moves with the arrow keys (the two options swap).
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault();
          const next = current() === 'dark' ? 'light' : 'dark';
          choose(next);
          e.currentTarget.querySelector<HTMLButtonElement>(`[data-theme-option="${next}"]`)?.focus();
        }}
      >
        {(['light', 'dark'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={theme === t}
            tabIndex={(theme ?? 'dark') === t ? 0 : -1}
            data-theme-option={t}
            className={theme === t ? 'on' : undefined}
            onClick={() => choose(t)}
          >
            {t === 'light' ? (
              <Sun size={17} strokeWidth={1.8} aria-hidden />
            ) : (
              <Moon size={17} strokeWidth={1.8} aria-hidden />
            )}
            {t === 'light' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
    );
  }

  const label =
    theme === undefined ? 'Switch theme' : theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button
      type="button"
      className={cx('icon-btn theme-toggle', className)}
      aria-label={label}
      title={label}
      onClick={() => choose(current() === 'dark' ? 'light' : 'dark')}
    >
      {/* Both icons are rendered; CSS shows the one for the current theme, so nothing flips after hydration. */}
      <Sun className="theme-sun" size={16} strokeWidth={1.7} aria-hidden />
      <Moon className="theme-moon" size={16} strokeWidth={1.7} aria-hidden />
    </button>
  );
}
