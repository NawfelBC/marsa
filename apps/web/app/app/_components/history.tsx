import { clockTime, shortDate } from '@marsa/core/metrics';
import { auditRepo, type TenantDb } from '@marsa/db';
import { Card, MobileCard, MobileSection, Timeline } from '@marsa/ui/legacy';

// "History" on a subject's page (02 §2.13): its audit entries, newest first, in the same words as the
// audit log. The full log, with filters and export, is in Settings › Data and security.

const LIMIT = 50;

async function entries(scope: TenantDb, subjectType: string, subjectIds: string[], timeZone: string) {
  const rows = (
    await Promise.all(
      subjectIds.map((subjectId) => auditRepo.listAudit(scope, { subjectType, subjectId, limit: LIMIT })),
    )
  )
    .flat()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, LIMIT);
  return rows.map((r) => ({
    id: r.id,
    title: r.summary,
    meta: `${shortDate(r.createdAt, timeZone)} ${clockTime(r.createdAt, timeZone)}`,
    state: 'done' as const,
  }));
}

export async function HistorySection({
  scope,
  subjectType,
  subjectIds,
  timeZone,
  variant,
}: {
  scope: TenantDb;
  subjectType: string;
  /** One subject, or several that are one thing to the reader (a quote and its revisions). */
  subjectIds: string[];
  timeZone: string;
  variant: 'desktop' | 'mobile';
}) {
  const items = await entries(scope, subjectType, subjectIds, timeZone);
  // An empty card at the foot of the page reads as something missing; the section appears with its
  // first entry (B143).
  if (items.length === 0) return null;
  const body = <Timeline label="History" items={items} />;
  if (variant === 'mobile')
    return (
      <MobileSection title="History">
        <MobileCard>{body}</MobileCard>
      </MobileSection>
    );
  return (
    <Card as="section" aria-label="History" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h2 className="m-h2">History</h2>
      {body}
    </Card>
  );
}
