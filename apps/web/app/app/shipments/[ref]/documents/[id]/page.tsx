import { extractedFields } from '@marsa/core/doc-fields';
import { shortDate } from '@marsa/core/metrics';
import { documentTitle } from '@marsa/core/shipments';
import { documentsRepo, shipmentsRepo, usersRepo } from '@marsa/db';
import {
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  MobileCard,
  MobileSection,
  PageHead,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { shellData } from '../../../../_shell/data';
import { AppScreen } from '../../../../_shell/screen';
import { VerifyButton, WaiveForm } from './forms';

export const metadata: Metadata = { title: 'Document' };

// The document viewer (02 §2.6): the file beside what the Documentation Officer read from it, each value
// with its confidence and the words it came from; "Mark verified" once a person agrees. A missing
// document can be marked not needed, with a reason (02 §3.3).

const STATE: Record<string, { label: string; tone: 'ok' | 'warn' | 'crit' | 'muted' | 'info' }> = {
  missing: { label: 'Missing', tone: 'crit' },
  received: { label: 'Received', tone: 'info' },
  verified: { label: 'Verified', tone: 'ok' },
  waived: { label: 'Not needed', tone: 'muted' },
  extracting: { label: 'Being read', tone: 'info' },
  needs_review: { label: 'Needs a look', tone: 'warn' },
  failed: { label: 'Could not be read', tone: 'crit' },
};

export default async function DocumentPage({ params }: { params: Promise<{ ref: string; id: string }> }) {
  const p = await params;
  const ref = decodeURIComponent(p.ref);
  if (!z.uuid().safeParse(p.id).success) notFound();
  const { scope, tenant, user } = await shellData();
  const actingAs = user.operator ? user.name : null;
  const shipment = await shipmentsRepo.getShipmentByRef(scope, ref);
  if (!shipment) notFound();
  const page = await documentsRepo.documentPage(scope, shipment.id, p.id);
  if (!page) notFound();
  const { requirement, document, file } = page;
  const tz = tenant.timezone;
  const base = `/app/shipments/${encodeURIComponent(shipment.ref)}`;
  const title = requirement
    ? documentTitle(requirement.docType, requirement.isDraft, requirement.label)
    : documentTitle(document!.docType, document!.isDraft, 'Document');
  const status =
    requirement?.status === 'missing' || requirement?.status === 'waived'
      ? requirement.status
      : document?.status === 'verified'
        ? 'verified'
        : document?.status === 'needs_review' ||
            document?.status === 'failed' ||
            document?.status === 'extracting'
          ? document.status
          : 'received';
  const chip = STATE[status] ?? STATE.received!;
  const fields = document ? extractedFields(document.extracted) : [];
  const verifier = document?.verifiedBy ? await usersRepo.getUser(scope, document.verifiedBy) : null;
  const waiver = requirement?.waivedBy ? await usersRepo.getUser(scope, requirement.waivedBy) : null;
  const canVerify =
    document !== null &&
    (document.status === 'extracted' || document.status === 'needs_review') &&
    fields.length > 0;
  const fileUrl = file ? `/api/files/${file.id}` : null;
  const isImage = file?.mimeType.startsWith('image/') ?? false;

  const sub = [
    chip.label,
    file ? `${file.filename} · ${shortDate(file.createdAt, tz)}` : null,
    requirement?.dueAt && status === 'missing' ? `needed by ${shortDate(requirement.dueAt, tz)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const verifiedLine =
    document?.status === 'verified' ? (
      <p className="m-desc" style={{ margin: 0 }}>
        Verified{verifier ? ` by ${verifier.name}` : ''}
        {document.verifiedAt ? ` on ${shortDate(document.verifiedAt, tz)}` : ''}.
      </p>
    ) : null;

  const fieldList =
    fields.length === 0 ? (
      <EmptyState>
        {!document
          ? 'No document has arrived yet.'
          : document.status === 'verified'
            ? // Verified without fields read: "yet" would suggest reading is still to come.
              'It was verified without fields read from it.'
            : 'Nothing was read from this document yet.'}
      </EmptyState>
    ) : (
      <dl className="m-stack" style={{ gap: 10, margin: 0 }}>
        {fields.map((f) => (
          <div key={f.path} className="m-inset" style={{ padding: '10px 12px', display: 'grid', gap: 2 }}>
            <dt className="m-meta" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>{f.label}</span>
              {f.confidence !== null ? (
                <span className="m-num" style={{ color: f.unclear ? 'var(--warn)' : undefined }}>
                  {Math.round(f.confidence * 100)}%{f.unclear ? ' · unclear' : ''}
                </span>
              ) : null}
            </dt>
            <dd style={{ margin: 0, fontWeight: 650, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
              {f.value}
            </dd>
            {f.quote && f.quote !== f.value ? (
              <dd className="m-desc" style={{ margin: 0, overflowWrap: 'anywhere' }}>
                Read from “{f.quote}”
              </dd>
            ) : null}
          </div>
        ))}
      </dl>
    );

  const missingPart =
    requirement?.status === 'missing' ? (
      <>
        <p className="m-desc" style={{ margin: 0 }}>
          {requirement.chaseCount > 0
            ? `Chased ${requirement.chaseCount} time${requirement.chaseCount === 1 ? '' : 's'}${
                requirement.lastChasedAt ? `, last on ${shortDate(requirement.lastChasedAt, tz)}` : ''
              }.`
            : 'Not chased yet.'}
        </p>
        <WaiveForm shipmentRef={shipment.ref} id={requirement.id} actingAs={actingAs} />
      </>
    ) : requirement?.status === 'waived' ? (
      <p className="m-desc" style={{ margin: 0 }}>
        Marked not needed{waiver ? ` by ${waiver.name}` : ''}: {requirement.waivedReason}
      </p>
    ) : null;

  const preview = fileUrl ? (
    isImage ? (
      // eslint-disable-next-line @next/next/no-img-element -- an authenticated file, not a static asset
      <img
        src={fileUrl}
        alt={title}
        style={{ width: '100%', borderRadius: 8, border: '1px solid var(--line)' }}
      />
    ) : file?.mimeType === 'application/pdf' ? (
      <iframe
        src={fileUrl}
        title={title}
        style={{
          width: '100%',
          height: 720,
          border: '1px solid var(--line)',
          borderRadius: 8,
          background: 'var(--surface-2)',
        }}
      />
    ) : (
      <EmptyState>This file cannot be shown here.</EmptyState>
    )
  ) : null;
  const openButton = fileUrl ? (
    <Button href={fileUrl} size="sm" target="_blank" rel="noopener noreferrer">
      Open the file
    </Button>
  ) : null;

  return (
    <AppScreen
      active="shipments"
      desktop={
        <>
          <Breadcrumbs
            items={[
              { label: 'Shipments', href: '/app/shipments' },
              { label: shipment.ref, href: base },
              { label: title },
            ]}
          />
          <PageHead
            eyebrow={`${shipment.ref} · Documentation Officer`}
            title={title}
            sub={sub}
            actions={
              canVerify ? (
                <VerifyButton shipmentRef={shipment.ref} id={p.id} actingAs={actingAs} />
              ) : undefined
            }
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            {preview ? (
              <Card
                as="section"
                aria-label="File"
                style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                <CardHeader title="File" action={openButton} />
                {preview}
              </Card>
            ) : null}
            <Card
              as="section"
              aria-label="What was read"
              style={{ flex: '2 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <CardHeader
                title={requirement?.status === 'missing' ? 'Missing' : 'What was read'}
                action={
                  <Chip tone={chip.tone} dot>
                    {chip.label}
                  </Chip>
                }
              />
              {verifiedLine}
              {missingPart}
              {requirement?.status === 'missing' ? null : fieldList}
            </Card>
          </div>
        </>
      }
      mobile={{
        title,
        subtitle: shipment.ref,
        back: { href: base, label: `Back to ${shipment.ref}` },
        body: (
          <>
            <MobileCard style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <Chip tone={chip.tone} dot>
                  {chip.label}
                </Chip>
              </div>
              <span className="m-desc">{sub}</span>
              {verifiedLine}
              {openButton}
            </MobileCard>
            {requirement?.status === 'missing' || requirement?.status === 'waived' ? (
              <MobileSection title="Missing">
                <MobileCard style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {missingPart}
                </MobileCard>
              </MobileSection>
            ) : fields.length === 0 && document?.status === 'verified' ? null : (
              <MobileSection title="What was read">
                <MobileCard>{fieldList}</MobileCard>
              </MobileSection>
            )}
          </>
        ),
        actionBar: canVerify ? (
          <VerifyButton shipmentRef={shipment.ref} id={p.id} actingAs={actingAs} />
        ) : undefined,
      }}
    />
  );
}
