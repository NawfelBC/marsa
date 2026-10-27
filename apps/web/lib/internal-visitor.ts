// Marks the founder's and team's own browsers so their visits can be filtered out of the site's
// analytics (B165). Opening any marketing page with ?internal=1 marks the browser, ?internal=0 clears
// it. The flag is set only by that deliberate visit and only in that browser; real visitors never get it.

export const INTERNAL_PARAM = 'internal';
export const INTERNAL_STORAGE_KEY = 'marsa_internal';

type FlagStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Whether this browser is marked internal, after applying ?internal=1 / ?internal=0. Storage that is
 * missing or throws (private windows, blocked site data) means "not internal", except that the
 * ?internal=1 visit itself still counts.
 */
export function resolveInternalVisitor(search: string, storage: FlagStorage | null): boolean {
  const param = new URLSearchParams(search).get(INTERNAL_PARAM);
  try {
    if (param === '1') storage?.setItem(INTERNAL_STORAGE_KEY, '1');
    if (param === '0') storage?.removeItem(INTERNAL_STORAGE_KEY);
  } catch {
    // Blocked storage: the flag can't be kept, so only this page view is marked.
  }
  if (param === '1') return true;
  if (param === '0') return false;
  try {
    return storage?.getItem(INTERNAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** The URL without the marker, so it never shows in analytics or gets shared by accident. */
export function withoutInternalParam(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has(INTERNAL_PARAM)) return null;
  url.searchParams.delete(INTERNAL_PARAM);
  return url.href;
}
