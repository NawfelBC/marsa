import { GROUP_LABEL, type SearchGroup, type SearchItem } from './items';

// What this person opened from search lately (the palette and the search page share it): per browser,
// per person and company, so a shared browser or "View as" never shows another's; only a convenience.

const RECENT_MAX = 5;
const GROUPS = Object.keys(GROUP_LABEL) as SearchGroup[];

const recentKey = (scope: string) => `marsa.search.recent:${scope}`;

export function readRecent(scope: string): SearchItem[] {
  try {
    const raw = window.localStorage.getItem(recentKey(scope));
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (i): i is SearchItem =>
          typeof i === 'object' &&
          i !== null &&
          typeof (i as SearchItem).title === 'string' &&
          typeof (i as SearchItem).href === 'string' &&
          // Only the app's own pages: a stored value is never trusted to be a safe address.
          (i as SearchItem).href!.startsWith('/app/') &&
          GROUPS.includes((i as SearchItem).group),
      )
      .map(({ status: _status, ...rest }) => rest)
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

export function remember(scope: string, item: SearchItem) {
  try {
    // A status is true when searched, not when read back later: it is never kept.
    const { status: _status, ...kept } = item;
    const rest = readRecent(scope).filter((i) => i.href !== item.href);
    window.localStorage.setItem(recentKey(scope), JSON.stringify([kept, ...rest].slice(0, RECENT_MAX)));
  } catch {
    // Private windows and blocked storage simply have no recents.
  }
}
