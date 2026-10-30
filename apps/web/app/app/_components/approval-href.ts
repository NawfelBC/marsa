import type { approvalsRepo } from '@marsa/db';

/** Where a decision opens: a document mismatch on its comparison page, everything else in Approvals. */
export const approvalHref = (a: Pick<approvalsRepo.PendingApproval, 'id' | 'kind'>) =>
  a.kind === 'resolve_mismatch' ? `/app/checks/${a.id}` : `/app/approvals/${a.id}`;
