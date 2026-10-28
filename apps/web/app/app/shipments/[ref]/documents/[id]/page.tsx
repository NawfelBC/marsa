import { extractedFields } from '@marsa/core/doc-fields';
import { shortDate } from '@marsa/core/metrics';
import { documentTitle } from '@marsa/core/shipments';
import { documentsRepo, shipmentsRepo, usersRepo } from '@marsa/db';
import { Breadcrumbs, Button, EmptyState, Section, StatusDot } from '@marsa/ui';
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
      <p className="meta" style={{ margin: 0 }}>
        Verified{verifier ? ` by ${verifier.name}` : ''}
        {document.verifiedAt ? ` on ${shortDate(document.verifiedAt, tz)}` : ''}.
      </p>
    ) : null;

  const fieldList =
    fields.length === 0 ? (
      <EmptyState title={!document ? 'Not received yet' : 'Nothing read'}>
        {!document
          ? 'No document has arrived yet.'
          : document.status === 'verified'
            ? // Verified without fields read: "yet" would suggest reading is still to come.
              'It was verified without fields read from it.'
            : 'Nothing was read from this document yet.'}
      </EmptyState>
    ) : (
      <dl className="read-list">
        {fields.map((f) => (
          <div key={f.path} className="read-field">
            <dt>
              <span>{f.label}</span>
              {f.confidence !== null ? (
                <span className={f.unclear ? 'num c-warn' : 'num'}>
                  {Math.round(f.confidence * 100)}%{f.unclear ? ' · unclear' : ''}
                </span>
              ) : null}
            </dt>
            <dd className="read-value">{f.value}</dd>
            {f.quote && f.quote !== f.value ? (
              <dd className="meta read-quote">Read from “{f.quote}”</dd>
            ) : null}
          </div>
        ))}
      </dl>
    );

  const missingPart =
    requirement?.status === 'missing' ? (
      <>
        <p className="meta" style={{ margin: 0 }}>
          {requirement.chaseCount > 0
            ? `Chased ${requirement.chaseCount} time${requirement.chaseCount === 1 ? '' : 's'}${
                requirement.lastChasedAt ? `, last on ${shortDate(requirement.lastChasedAt, tz)}` : ''
              }.`
            : 'Not chased yet.'}
        </p>
        <WaiveForm shipmentRef={shipment.ref} id={requirement.id} actingAs={actingAs} />
      </>
    ) : requirement?.status === 'waived' ? (
      <p className="meta" style={{ margin: 0 }}>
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
          background: 'var(--subtle)',
        }}
      />
    ) : (
      <EmptyState title="No preview">This file cannot be shown here; open it instead.</EmptyState>
    )
  ) : null;
  const openButton = fileUrl ? (
    <Button href={fileUrl} size="sm" target="_blank" rel="noopener noreferrer">
      Open the file
    </Button>
  ) : null;

  const state = <StatusDot tone={chip.tone}>{chip.label}</StatusDot>;
  return (
    <AppScreen
      active="shipments"
      mainClassName="sd"
      desktop={
        <>
          <header className="sd-head">
            <Breadcrumbs
              items={[
                { label: 'Shipments', href: '/app/shipments' },
                { label: shipment.ref, href: base },
                { label: title },
              ]}
            />
            <div className="sd-head-row">
              <div className="sd-head-text">
                <span className="meta">{`${shipment.ref} · Documentation Officer`}</span>
                <h1 className="h1 sd-title">{title}</h1>
                <span className="meta">{sub}</span>
              </div>
              {canVerify ? <VerifyButton shipmentRef={shipment.ref} id={p.id} actingAs={actingAs} /> : null}
            </div>
          </header>
          <div className="sd-cols">
            {preview ? (
              <Section title="File" action={openButton} className="sd-main">
                {preview}
              </Section>
            ) : null}
            <Section
              title={requirement?.status === 'missing' ? 'Missing' : 'What was read'}
              action={state}
              className={preview ? 'sd-aside' : 'sd-main'}
            >
              {verifiedLine}
              {missingPart}
              {requirement?.status === 'missing' ? null : fieldList}
            </Section>
          </div>
        </>
      }
      mobile={{
        title,
        subtitle: shipment.ref,
        back: { href: base, label: `Back to ${shipment.ref}` },
        body: (
          <>
            <h1 className="sr-only">{title}</h1>
            <div className="group pad-m stack" style={{ gap: 10 }}>
              <div>{state}</div>
              <span className="meta">{sub}</span>
              {verifiedLine}
              {openButton}
            </div>
            {requirement?.status === 'missing' || requirement?.status === 'waived' ? (
              <Section title="Missing">
                <div className="group pad-m stack" style={{ gap: 10 }}>
                  {missingPart}
                </div>
              </Section>
            ) : fields.length === 0 && document?.status === 'verified' ? null : (
              <Section title="What was read">
                <div className="group pad-m">{fieldList}</div>
              </Section>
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
