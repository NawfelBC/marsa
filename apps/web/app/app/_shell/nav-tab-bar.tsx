'use client';

import { MobileScreenSkeleton, TabBar, type MobileSkeletonShape, type TabBarItem } from '@marsa/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type PointerEvent, type ReactNode } from 'react';
import { usePendingNavigation } from '../../_components/pending-navigation';

/** What a tab's screen looks like before its data arrives. */
export interface TabScreen {
  /** The screen's phone title, the same words its page sets. */
  title: string;
  /** Home: the logo before the company name. */
  brand?: boolean;
  shape: MobileSkeletonShape;
  /** The top bar's search and notifications buttons (the screens that carry them). */
  actions?: boolean;
}

// The phone layout's breakpoint (marsa.css `.only-mobile`): the desktop never shows this tab bar.
const PHONE = '(max-width: 767px)';
// A screen that arrives within this time (already prefetched) replaces the old one directly, with no
// flash of grey blocks; a slower one shows its outline from here on.
export const OUTLINE_DELAY_MS = 90;

/** The phone asked to save data (Data Saver, Lite mode): fetch nothing it did not ask for. */
function saveData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

type Router = ReturnType<typeof useRouter>;
type PrefetchKind = NonNullable<Parameters<Router['prefetch']>[1]>['kind'];
// The whole page, not only its loading boundary (there is none): the tab opens with its content.
const FULL = 'full' as PrefetchKind;

/**
 * The phone's tab bar with a native app's response (B213). A tap lights the tab at once and, if the screen
 * is not ready within OUTLINE_DELAY_MS, draws its title and outline over the old one until it arrives. The
 * other tabs' pages are fetched ahead while this one is idle, so most taps open with their content.
 */
export function NavTabBar({
  items,
  screens,
  actions,
}: {
  items: TabBarItem[];
  screens: Partial<Record<string, TabScreen>>;
  /** How the top bar's search and notifications buttons look, for the screens that carry them. */
  actions: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const pending = usePendingNavigation();
  const target = pending ? items.find((t) => t.href === pending.pathname) : undefined;
  // A tap on the screen already shown (a filter reset, a reload) keeps it in place.
  const switching = target && target.href !== pathname ? target : undefined;
  // One outline per run of taps: a second tap retitles the outline already up instead of hiding it.
  const switchId = switching && pending ? pending.since : null;

  const [outlineFor, setOutlineFor] = useState<number | null>(null);
  useEffect(() => {
    if (switchId === null) return;
    const timer = setTimeout(() => setOutlineFor(switchId), OUTLINE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [switchId]);
  const screen = switching && outlineFor === switchId ? screens[switching.key] : undefined;

  // Fetch the other tabs once this screen is idle, and again when the phone comes back to the app. The
  // router keeps each for staleTimes.static (next.config.ts) and skips a fetch while it is fresh.
  const others = items
    .filter((t) => t.href !== pathname)
    .map((t) => t.href)
    .join(' ');
  useEffect(() => {
    if (!others || !window.matchMedia(PHONE).matches || saveData()) return;
    const prefetchAll = () => {
      for (const href of others.split(' ')) router.prefetch(href, { kind: FULL });
    };
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(prefetchAll, { timeout: 1500 })
      : window.setTimeout(prefetchAll, 300);
    const onVisible = () => {
      if (document.visibilityState === 'visible') prefetchAll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [others, router]);

  // A finger on a tab: refresh its page if the earlier fetch has gone stale (a fresh one is kept).
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const href = (event.target as Element).closest('.tabbar a')?.getAttribute('href');
    if (href && href !== pathname && !saveData()) router.prefetch(href, { kind: FULL });
  };

  return (
    <div className="tabbar-host" onPointerDown={onPointerDown}>
      {screen ? (
        <MobileScreenSkeleton
          title={screen.title}
          brand={screen.brand}
          actions={screen.actions ? actions : undefined}
          shape={screen.shape}
        />
      ) : null}
      {/* Always on the page, so its words are read out when they change (the outline itself is silent). */}
      <span role="status" className="sr-only">
        {screen && switching ? `Loading ${switching.label}` : ''}
      </span>
      <TabBar items={items} pendingKey={switching?.key} />
    </div>
  );
}
