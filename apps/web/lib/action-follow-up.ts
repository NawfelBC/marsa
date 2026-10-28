/**
 * True for the GET that Next.js makes from the server after a server action calls `redirect('/x')`.
 *
 * Next fetches `/x` itself with the action's headers and streams the answer back as the new page. If the
 * proxy answers that fetch with a redirect to the sign-in page, the fetch follows it and the sign-in page is
 * shown under `/x`'s URL until a refresh (B96, and again after creating a tenant). Answering with a plain
 * 401 makes Next drop the shortcut and navigate the browser to `/x` itself, with the browser's own cookies.
 *
 * The proxy cannot see the `rsc` header (Next strips it before the proxy runs), but the action's
 * `Accept: text/x-component` is forwarded with the fetch. An action POST has the same header, so only GET
 * counts; a signed-out visitor's own page loads and the router's fetches do not send it.
 */
export function isActionFollowUp(method: string, headers: Pick<Headers, 'get'>): boolean {
  return method === 'GET' && (headers.get('accept') ?? '').includes('text/x-component');
}
