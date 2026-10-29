// The inbox keeps its view and page in the URL, also while a message is open beside the list.

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

/** Desktop tabs: All, Needs a person, Linked, Unlinked; the phone's: All, Emails, WhatsApp, Needs a person. */
export const INBOX_VIEWS = ['all', 'review', 'linked', 'unlinked', 'email', 'whatsapp'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export interface InboxQuery {
  view: InboxView;
  page: number;
}

export function parseInboxQuery(params: Params): InboxQuery {
  const view = one(params.view);
  const page = Number(one(params.page) ?? '1');
  return {
    view: INBOX_VIEWS.find((v) => v === view) ?? 'all',
    page: Number.isInteger(page) && page > 0 && page <= 10_000 ? page : 1,
  };
}

/** `/app/inbox[/id]?…` for a query, with overrides; a new view starts on its first page. */
export function inboxHref(
  query: InboxQuery,
  overrides: { view?: InboxView; page?: number; id?: string | null } = {},
): string {
  const view = overrides.view ?? query.view;
  const page = overrides.page ?? (overrides.view && overrides.view !== query.view ? 1 : query.page);
  const id = overrides.id === undefined ? null : overrides.id;
  const search = new URLSearchParams();
  if (view !== 'all') search.set('view', view);
  if (page > 1) search.set('page', String(page));
  const s = search.toString();
  const path = id ? `/app/inbox/${id}` : '/app/inbox';
  return s ? `${path}?${s}` : path;
}
