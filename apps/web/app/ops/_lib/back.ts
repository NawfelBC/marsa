// Where an operator form returns to after its action: a path inside one console section, resolved the way
// the browser would ("/ops/errors/../app" is "/app", which is refused), with its query kept.

export function backTo(raw: unknown, section: string, fallback: string): string {
  if (typeof raw !== 'string' || raw.length > 2000 || !raw.startsWith('/') || raw.startsWith('//'))
    return fallback;
  let url: URL;
  try {
    url = new URL(raw, 'http://ops.invalid');
  } catch {
    return fallback;
  }
  if (url.origin !== 'http://ops.invalid') return fallback;
  if (url.pathname !== section && !url.pathname.startsWith(`${section}/`)) return fallback;
  return `${url.pathname}${url.search}`;
}
