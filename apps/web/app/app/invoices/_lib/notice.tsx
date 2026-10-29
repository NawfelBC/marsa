import { StatusDot } from '@marsa/ui';

type Params = Record<string, string | string[] | undefined>;

/** One-line confirmations after an action (?posted=14, ?asked=1, ...). */
export function noticeFor(query: Params, supplier: string | null) {
  const posted = typeof query.posted === 'string' ? Number(query.posted) : Number.NaN;
  const text =
    Number.isInteger(posted) && posted > 0
      ? `Posting ${posted} invoice${posted === 1 ? '' : 's'}. Each one shows as posted when it is done.`
      : query.corrected
        ? 'Posting with the corrected total. The note is in the posting memo.'
        : query.approved
          ? 'Approved. It is posted in a moment.'
          : query.asked
            ? `The Accounts Payable Officer is drafting the email to ${supplier ?? 'the supplier'}. It will wait in Approvals for you.`
            : query.uploaded
              ? 'Uploaded. The Accounts Payable Officer is reading it and will add it here in a moment.'
              : null;
  return text ? (
    <p className="ap-note" role="status">
      <StatusDot tone="ok">{text}</StatusDot>
    </p>
  ) : null;
}
