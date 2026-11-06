import { createHash } from 'node:crypto';
import { parsePayload } from '@marsa/core/approval-kinds';
import { requiredRoleFor } from '@marsa/core/approvals';
import { anchorNow, at, atClock, type Anchor, type AnchorOffset } from '@marsa/core/anchor';
import { crossCheck } from '@marsa/core/crosscheck';
import { sourceFromExtraction, sourceFromShipment } from '@marsa/core/crosscheck-sources';
import { normalizeOrganizationName } from '@marsa/core/names';
import { TASK_PLANS } from '@marsa/core/live';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { dedupKey, milestoneTitle } from '@marsa/core/tracking';
import { newTraceId } from '@marsa/core/trace';
import {
  agrees,
  invoiceChecks,
  type DemoDataset,
  type DemoOrganization,
  type SeedDocument,
  type SeedMessage,
  type SeedShipment,
} from '@marsa/fixtures';
import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../client';
import { checkDetails } from '../repos/check-details';
import { normalizeRef } from '../repos/shipments';
import * as s from '../schema';

// Inserts the generated demo dataset (09 §1.5–1.6) for one tenant: organizations, shipments with their
// requirements, documents, emails and timelines, quotes, approvals, supplier invoices, checks and the
// crew task rows. Keys become ids and anchor offsets become instants here.

const BATCH = 500;

async function insertMany<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += BATCH) await insert(rows.slice(i, i + BATCH));
}

export interface DatasetContext {
  tenantId: string;
  anchor: Anchor;
  timeZone: string;
  users: Record<string, string>;
  mailboxes: Record<string, string>;
  emailConnectionId: string;
  whatsappConnectionId: string;
  /** The tenant's WhatsApp number (the chats' "to"). */
  whatsappNumber: string;
}

export interface DatasetResult {
  organizations: Record<string, string>;
  shipments: Record<string, string>;
}

export async function insertDataset(
  tx: Database,
  ctx: DatasetContext,
  organizationsList: DemoOrganization[],
  data: DemoDataset,
): Promise<DatasetResult> {
  const { tenantId } = ctx;
  const t = (o: AnchorOffset) => at(ctx.anchor, o);
  const opt = (o: AnchorOffset | undefined | null) => (o ? t(o) : null);
  const traceId = newTraceId();

  // ---- organizations and contacts ----
  const organizations: Record<string, string> = {};
  const contacts: Record<string, string> = {};
  const contactByPhone = new Map<string, string>();
  /** A contact by its organisation and email (B271): the seeded rate request's recipients point at them. */
  const contactByEmail = new Map<string, string>();
  const isSupplier = (o: (typeof organizationsList)[number]) =>
    ['partner_agent', 'carrier', 'supplier'].includes(o.kind) || (o.roles ?? []).includes('supplier');
  for (const o of organizationsList) {
    const emails = (o.emails ?? []).map((e) => e.toLowerCase());
    const [row] = await tx
      .insert(s.organizations)
      .values({
        tenantId,
        name: o.name,
        nameNormalized: normalizeOrganizationName(o.name),
        kind: o.kind,
        roles: [...new Set([o.kind, ...(o.roles ?? [])])],
        flags: o.flags ?? {},
        trn: o.trn ?? null,
        country: o.country,
        city: o.city ?? null,
        emails,
        emailDomains: [...new Set(emails.map((e) => e.split('@')[1]!))],
        paymentTermsDays: o.paymentTermsDays ?? null,
        preferredLanguage: o.preferredLanguage ?? 'en',
        tags: o.tags ?? [],
      })
      .returning({ id: s.organizations.id });
    organizations[o.key] = row!.id;
    const hasDefault = (o.contacts ?? []).some((c) => c.isDefault);
    for (const [index, c] of (o.contacts ?? []).entries()) {
      const [contact] = await tx
        .insert(s.contacts)
        .values({
          tenantId,
          organizationId: row!.id,
          name: c.name,
          salutation: c.salutation ?? null,
          email: c.email ?? null,
          phone: c.phone ?? null,
          whatsappPhone: c.whatsappPhone ?? null,
          roleTitle: c.roleTitle ?? null,
          isPrimary: hasDefault ? c.isDefault === true : index === 0,
          notes: c.notes ?? null,
          priority: c.priority ?? 1,
          coverage: (c.coverage ?? {}) as Record<string, unknown>,
          addedBy: isSupplier(o) ? 'seed' : null,
        })
        .returning({ id: s.contacts.id });
      if (index === 0) contacts[o.key] = contact!.id;
      if (c.whatsappPhone) contactByPhone.set(c.whatsappPhone, contact!.id);
      if (c.email) contactByEmail.set(`${o.key}|${c.email.toLowerCase()}`, contact!.id);
    }
    // A supplier with addresses but no people listed: each address is a contact named after the company,
    // the first the default, as migration 0039 makes them (B271). Not in `contacts`: nothing else seeded
    // points at them.
    if (isSupplier(o) && !(o.contacts ?? []).length && emails.length)
      await tx.insert(s.contacts).values(
        emails.map((email, i) => ({
          tenantId,
          organizationId: row!.id,
          name: o.name,
          email,
          isPrimary: i === 0,
          addedBy: 'seed',
        })),
      );
  }
  const org = (key: string | undefined) => (key ? (organizations[key] ?? null) : null);
  const quoteThread = (number: string) => `demo-quote-${number}`;

  // ---- shipments ----
  const shipments: Record<string, string> = {};
  const shipmentRows = data.shipments.map((sh) =>
    shipmentValues(tenantId, sh, t, opt, org, ctx.users.faisal!),
  );
  await insertMany(shipmentRows, async (chunk) => {
    const rows = await tx
      .insert(s.shipments)
      .values(chunk)
      .returning({ id: s.shipments.id, ref: s.shipments.ref });
    for (const r of rows) shipments[r.ref] = r.id;
  });

  // ---- messages (shipment emails, then quote requests) ----
  let externalSeq = 0;
  // Each email gets an Internet message id, so the Outlook add-in finds it as it would a real one.
  const messageValues = (m: SeedMessage, shipmentId: string | null, threadId: string | null = null) => ({
    tenantId,
    channel: 'email' as const,
    direction: 'inbound' as const,
    mailboxId: ctx.mailboxes[m.mailbox] ?? null,
    connectionId: ctx.emailConnectionId,
    externalId: `demo-${++externalSeq}`,
    internetMessageId: `<demo-${externalSeq}@mail.kanzaracargo.ae>`,
    fromAddress: m.fromAddress,
    fromName: m.fromName,
    to: [`${m.mailbox === 'operations' ? 'ops' : m.mailbox}@kanzaracargo.ae`],
    subject: m.subject,
    threadId,
    bodyText: m.bodyText ?? null,
    language: 'en' as const,
    receivedAt: t(m.received),
    classification: m.classification,
    classificationConfidence: 0.97,
    summary: m.summary ?? null,
    organizationId: org(m.organization),
    shipmentId,
    linkMethod: shipmentId ? (m.linkMethod ?? ('reference_match' as const)) : null,
    linkConfidence: shipmentId ? 1 : null,
    status: 'processed' as const,
    createdAt: t(m.received),
  });
  const messageIds = new Map<SeedShipment, Map<string, string>>();
  const shipmentMessages = data.shipments.flatMap((sh) => sh.messages.map((m) => ({ sh, m })));
  await insertMany(shipmentMessages, async (chunk) => {
    const rows = await tx
      .insert(s.messages)
      .values(chunk.map(({ sh, m }) => messageValues(m, shipments[sh.ref]!)))
      .returning({ id: s.messages.id });
    chunk.forEach(({ sh, m }, i) => {
      if (!m.key) return;
      const map = messageIds.get(sh) ?? new Map<string, string>();
      map.set(m.key, rows[i]!.id);
      messageIds.set(sh, map);
    });
  });
  const quoteMessageIds = new Map<string, string>();
  await insertMany(data.quotes, async (chunk) => {
    const rows = await tx
      .insert(s.messages)
      .values(
        chunk.map((q) =>
          messageValues(
            q.request,
            q.shipment ? (shipments[q.shipment] ?? null) : null,
            quoteThread(q.number),
          ),
        ),
      )
      .returning({ id: s.messages.id });
    chunk.forEach((q, i) => quoteMessageIds.set(q.number, rows[i]!.id));
  });
  // The customer's replies in a quote's thread (Gulf Steel's "second option", the Quotes pipeline).
  const replies = data.quotes.flatMap((q) =>
    (q.replies ?? []).map((m) => messageValues(m, null, quoteThread(q.number))),
  );
  if (replies.length) await tx.insert(s.messages).values(replies);

  // ---- files and documents ----
  const documentIds = new Map<SeedDocument, string>();
  const docs = data.shipments.flatMap((sh) => [
    ...sh.requirements.filter((r) => r.document).map((r) => ({ sh, d: r.document! })),
    ...sh.otherDocuments.map((d) => ({ sh, d })),
  ]);
  let fileSeq = 0;
  await insertMany(docs, async (chunk) => {
    const fileRows = await tx
      .insert(s.files)
      .values(
        chunk.map(({ sh, d }) => {
          // A committed fixture PDF is served from the repository (the files route); others get a sample page.
          const key = d.file
            ? `fixture/${tenantId}/${d.file}`
            : `demo/${tenantId}/${sh.ref}/${++fileSeq}-${d.filename}`;
          return {
            tenantId,
            storageKey: key,
            filename: `${sh.ref}-${d.filename}`,
            mimeType: 'application/pdf',
            sizeBytes: 48_000,
            sha256: createHash('sha256').update(key).digest('hex'),
            pageCount: 1,
            source: 'email_attachment' as const,
            messageId: d.message ? (messageIds.get(sh)?.get(d.message) ?? null) : null,
            createdAt: t(d.received),
          };
        }),
      )
      .returning({ id: s.files.id });
    const docRows = await tx
      .insert(s.documents)
      .values(
        chunk.map(({ sh, d }, i) => ({
          tenantId,
          fileId: fileRows[i]!.id,
          shipmentId: shipments[sh.ref]!,
          messageId: d.message ? (messageIds.get(sh)?.get(d.message) ?? null) : null,
          docType: d.docType,
          docTypeConfidence: 0.98,
          isDraft: d.isDraft ?? false,
          pageStart: 1,
          pageEnd: 1,
          status: d.status,
          extracted: d.extraction ?? d.fields ?? {},
          fieldLocations: d.locations ?? {},
          extractionSchemaVersion: 1,
          overallConfidence: 0.95,
          extractedAt: opt(d.extracted),
          verifiedAt: d.status === 'verified' ? opt(d.extracted) : null,
          createdAt: t(d.received),
        })),
      )
      .returning({ id: s.documents.id });
    chunk.forEach(({ d }, i) => documentIds.set(d, docRows[i]!.id));
  });

  // ---- requirements, events, financials ----
  const requirementRows = data.shipments.flatMap((sh) =>
    sh.requirements.map((r) => ({
      tenantId,
      shipmentId: shipments[sh.ref]!,
      docType: r.docType,
      alsoAccepts: r.alsoAccepts,
      isDraft: r.isDraft,
      label: r.label,
      requiredForStage: r.requiredForStage,
      dueAt: opt(r.due),
      status: r.status,
      documentId: r.document ? (documentIds.get(r.document) ?? null) : null,
      lastChasedAt: opt(r.lastChased),
      chaseCount: r.chaseCount ?? 0,
      waivedReason: r.waivedReason ?? null,
      createdAt: opt(sh.booked) ?? t({ minutes: -60 }),
    })),
  );
  await insertMany(requirementRows, (chunk) => tx.insert(s.documentRequirements).values(chunk));
  const eventRows = data.shipments.flatMap((sh) =>
    sh.events.map((e) => ({
      tenantId,
      shipmentId: shipments[sh.ref]!,
      kind: e.kind,
      title: e.title,
      actorType: e.actor === 'system' ? ('system' as const) : ('crew' as const),
      actorRoleKey: e.actor === 'system' ? null : e.actor,
      toStage: e.toStage ?? null,
      occurredAt: t(e.at),
    })),
  );
  await insertMany(eventRows, (chunk) => tx.insert(s.shipmentEvents).values(chunk));

  // ---- transport milestones read from carrier emails, and free-time alerts already sent (FEATURES-WOW §6) ----
  const tracked = data.shipments.filter((sh) => sh.milestones?.length);
  const milestoneRows = tracked.flatMap((sh) =>
    sh.milestones!.map((m) => {
      const shipmentId = shipments[sh.ref]!;
      const fact = {
        kind: m.kind,
        classifier: m.classifier,
        at: t(m.at),
        dateOnly: false,
        locationCode: m.location[0],
        locationName: m.location[1],
        containerNumber: m.container ?? null,
      };
      return {
        tenantId,
        shipmentId,
        containerNumber: fact.containerNumber,
        kind: fact.kind,
        classifier: fact.classifier,
        eventAt: fact.at,
        locationCode: fact.locationCode,
        locationName: fact.locationName,
        vessel: m.vessel ?? null,
        voyage: m.voyage ?? null,
        flight: m.flight ?? null,
        source: m.source,
        messageId: m.message ? (messageIds.get(sh)?.get(m.message) ?? null) : null,
        evidence: { quote: m.quote },
        receivedAt: t(m.received),
        dedupKey: dedupKey(shipmentId, fact),
      };
    }),
  );
  await insertMany(milestoneRows, (chunk) => tx.insert(s.transportEvents).values(chunk));
  // One timeline line per email, as the crew writes it when it reads one.
  const timelineRows = tracked.flatMap((sh) => {
    const byMessage = new Map<string, NonNullable<SeedShipment['milestones']>>();
    for (const m of sh.milestones!)
      byMessage.set(m.message ?? '', [...(byMessage.get(m.message ?? '') ?? []), m]);
    return [...byMessage.entries()].map(([key, ms]) => ({
      tenantId,
      shipmentId: shipments[sh.ref]!,
      kind: 'transport_milestone' as const,
      title: [
        ...new Set(
          ms.map((m) =>
            milestoneTitle({
              kind: m.kind,
              classifier: m.classifier,
              locationName: m.location[1],
              locationCode: m.location[0],
            }),
          ),
        ),
      ].join(' · '),
      body: `From the carrier's email: “${ms[0]!.quote}”`,
      actorType: 'crew' as const,
      actorRoleKey: 'operations_coordinator' as const,
      messageId: key ? (messageIds.get(sh)?.get(key) ?? null) : null,
      occurredAt: new Date(Math.max(...ms.map((m) => t(m.received).getTime()))),
    }));
  });
  await insertMany(timelineRows, (chunk) => tx.insert(s.shipmentEvents).values(chunk));
  const alertRows = data.shipments.flatMap((sh) =>
    (sh.freeTimeAlerts ?? []).map((a) => ({
      tenantId,
      shipmentId: shipments[sh.ref]!,
      containerNumber: a.container,
      clock: a.clock,
      threshold: a.threshold,
      approvalId: null,
      createdAt: t(a.at),
    })),
  );
  await insertMany(alertRows, (chunk) => tx.insert(s.freeTimeAlerts).values(chunk));
  const financialRows = data.shipments
    .filter((sh) => sh.financials)
    .map((sh) => {
      const { billedMinor, costMinor } = sh.financials!;
      const margin = billedMinor - costMinor;
      return {
        tenantId,
        shipmentId: shipments[sh.ref]!,
        currency: 'AED',
        billedTotalMinor: billedMinor,
        costTotalMinor: costMinor,
        marginMinor: margin,
        markupPercent: costMinor > 0 ? Math.round((margin / costMinor) * 10_000) / 100 : null,
        grossMarginPercent: billedMinor > 0 ? Math.round((margin / billedMinor) * 10_000) / 100 : null,
        computedAt: t({ minutes: -30 }),
      };
    });
  await insertMany(financialRows, (chunk) => tx.insert(s.shipmentFinancials).values(chunk));

  // ---- quotes ----
  const quoteIds = new Map<string, string>();
  await insertMany(data.quotes, async (chunk) => {
    const rows = await tx
      .insert(s.quotes)
      .values(
        chunk.map((q) => ({
          tenantId,
          number: q.number,
          customerId: org(q.customer),
          contactId: contacts[q.customer] ?? null,
          requestMessageId: quoteMessageIds.get(q.number)!,
          mode: q.mode,
          direction: q.direction,
          originCode: q.origin[0],
          originName: q.origin[1],
          destinationCode: q.destination[0],
          destinationName: q.destination[1],
          cargo: q.readyDate
            ? { ...q.cargo, readyDate: localDateString(t(q.readyDate), 'Asia/Dubai') }
            : q.cargo,
          chargeableWeightKg: q.chargeableWeightKg ?? null,
          options: q.options,
          selectedOptionIndex: q.selectedOptionIndex ?? null,
          extractedEvidence: q.extractedEvidence ?? {},
          validUntil: q.validUntil ? localDateString(t(q.validUntil), 'Asia/Dubai') : null,
          outcomeAt: opt(q.outcomeAt),
          outcomeReason: q.outcomeReason ?? null,
          handedToPersonReason: q.handedToPerson ?? null,
          followupCount: q.followupCount ?? 0,
          lastFollowupAt: opt(q.lastFollowupAt),
          status: q.status,
          currency: 'AED',
          sentAt: opt(q.sent),
          requestReceivedAt: t(q.requestReceived),
          firstReplySeconds: q.firstReplySeconds ?? null,
          shipmentId: q.shipment ? (shipments[q.shipment] ?? null) : null,
          sourceChannel: 'email' as const,
          createdAt: t(q.requestReceived),
        })),
      )
      .returning({ id: s.quotes.id, number: s.quotes.number });
    for (const r of rows) quoteIds.set(r.number, r.id);
  });
  // ---- partner rate requests (Horizon Foods: 3 of 4 East Africa rates in) ----
  for (const rr of data.rateRequests) {
    const quote = data.quotes.find((q) => q.customer === rr.quoteOf && q.status === 'pending_approval');
    const [request] = await tx
      .insert(s.rateRequests)
      .values({
        tenantId,
        ref: rr.ref,
        quoteId: quote ? (quoteIds.get(quote.number) ?? null) : null,
        lane: rr.lane,
        cargo: rr.cargo,
        status: rr.status,
        deadlineAt: t(rr.deadline),
        createdAt: t(rr.created),
        updatedAt: t(rr.created),
      })
      .returning({ id: s.rateRequests.id });
    for (const r of rr.recipients) {
      const partnerId = org(r.partner)!;
      await tx.insert(s.rateRequestRecipients).values({
        tenantId,
        rateRequestId: request!.id,
        partnerId,
        status: r.status,
      });
      if (!r.reply) continue;
      const [message] = await tx
        .insert(s.messages)
        .values(messageValues(r.reply.message, null, `demo-rr-${rr.ref}-${r.partner}`))
        .returning({ id: s.messages.id });
      await tx.insert(s.rateResponses).values({
        tenantId,
        rateRequestId: request!.id,
        partnerId,
        messageId: message!.id,
        priceLines: r.reply.lines,
        totalMinor: r.reply.totalMinor,
        currency: r.reply.currency,
        validUntil: localDateString(t({ days: r.reply.validUntilDay }), ctx.timeZone),
        transitDays: r.reply.transitDays,
        conditions: r.reply.conditions,
        confidence: 0.95,
        isBest: r.reply.isBest,
        createdAt: t(r.reply.message.received),
      });
    }
  }

  // ---- per-leg contacts (B271): Q-1170, door to door from Mumbai, three legs to three people ----
  {
    const rfq = data.contactRfq;
    const [quote] = await tx
      .insert(s.quotes)
      .values({
        tenantId,
        number: rfq.quote.number,
        customerId: org(rfq.quote.customer),
        contactId: contacts[rfq.quote.customer] ?? null,
        mode: rfq.quote.mode,
        direction: rfq.quote.direction,
        originCode: rfq.quote.origin[0],
        originName: rfq.quote.origin[1],
        destinationCode: rfq.quote.destination[0],
        destinationName: rfq.quote.destination[1],
        cargo: rfq.quote.cargo,
        status: 'needs_rates',
        currency: 'AED',
        // Entered by a person, not from a customer's email: outside October's request figures.
        sourceChannel: 'manual',
        requestReceivedAt: t(rfq.quote.received),
        createdAt: t(rfq.quote.received),
        updatedAt: t(rfq.request.created),
      })
      .returning({ id: s.quotes.id });
    const [request] = await tx
      .insert(s.rateRequests)
      .values({
        tenantId,
        ref: rfq.request.ref,
        quoteId: quote!.id,
        lane: rfq.request.lane,
        cargo: rfq.quote.cargo,
        status: 'partially_answered',
        deadlineAt: t(rfq.request.deadline),
        legs: rfq.request.plan as unknown as Record<string, unknown>,
        createdAt: t(rfq.request.created),
        updatedAt: t(rfq.request.created),
      })
      .returning({ id: s.rateRequests.id });
    for (const r of rfq.recipients) {
      const partnerId = org(r.supplier)!;
      // The routing names contacts by email in the fixtures: here, by their rows.
      const contactOf = (email: string) => contactByEmail.get(`${r.supplier}|${email.toLowerCase()}`) ?? null;
      const routing = {
        ...r.routing,
        picks: r.routing.picks.map((p) => ({ ...p, id: contactOf(p.email) })),
      };
      const contactId = routing.picks[0]?.id ?? null;
      await tx.insert(s.rateRequestRecipients).values({
        tenantId,
        rateRequestId: request!.id,
        partnerId,
        status: r.status,
        reason: r.reason,
        leg: r.leg,
        contactId,
        routing: routing as unknown as Record<string, unknown>,
        repliedAt: r.reply ? t(r.reply.message.received) : null,
        chasedAt: r.chased ? t(r.chased) : null,
      });
      if (!r.reply) continue;
      const [message] = await tx
        .insert(s.messages)
        .values(messageValues(r.reply.message, null, `demo-rr-${rfq.request.ref}-${r.supplier}`))
        .returning({ id: s.messages.id });
      await tx.insert(s.rateResponses).values({
        tenantId,
        rateRequestId: request!.id,
        partnerId,
        messageId: message!.id,
        priceLines: r.reply.lines,
        totalMinor: r.reply.totalMinor,
        currency: r.reply.currency,
        validUntil: localDateString(t({ days: r.reply.validUntilDay }), ctx.timeZone),
        transitDays: r.reply.transitDays,
        confidence: 0.95,
        leg: r.leg,
        contactId,
        createdAt: t(r.reply.message.received),
      });
    }
  }

  // Checks run on quotes (Q-1194: rates valid, not hazardous, chargeable weight, margin floor).
  const quoteChecks = data.quotes.flatMap((q) =>
    (q.checks ?? []).map((c) => ({
      tenantId,
      kind: c.kind,
      subjectType: 'quote' as const,
      subjectId: quoteIds.get(q.number)!,
      field: c.field,
      result: 'pass' as const,
      severity: 'info' as const,
      status: 'resolved' as const,
      message: c.message,
      details: c.details ?? {},
      createdAt: t(q.requestReceived),
    })),
  );
  await insertMany(quoteChecks, (chunk) => tx.insert(s.checks).values(chunk));

  // ---- approvals ----
  // Evidence may name a date as an anchor offset (a rate sheet's validity): stored as a local date.
  const resolveEvidence = (evidence: Record<string, unknown> | undefined): Record<string, unknown> => {
    const sheet = evidence?.rateSheet as { name: string; validTo?: AnchorOffset } | undefined;
    if (!evidence || !sheet?.validTo || typeof sheet.validTo !== 'object') return evidence ?? {};
    return { ...evidence, rateSheet: { ...sheet, validTo: localDateString(t(sheet.validTo), ctx.timeZone) } };
  };
  const approvalIds = new Map<string, string>();
  await insertMany(data.approvals, async (chunk) => {
    const rows = await tx
      .insert(s.approvals)
      .values(
        chunk.map((a) => {
          const original = a.edited ? { ...a.payload, draft: 'original' } : a.payload;
          const quoteId =
            typeof a.payload.quoteNumber === 'string' ? quoteIds.get(a.payload.quoteNumber) : undefined;
          return {
            tenantId,
            crewRoleKey: a.crewRoleKey,
            kind: a.kind,
            title: a.title,
            summary: a.summary,
            priority: a.priority,
            status: a.status,
            payload: a.payload,
            originalPayload: original,
            evidence: resolveEvidence(a.evidence),
            subjectType: quoteId ? 'quote' : null,
            subjectId: quoteId ?? null,
            shipmentId: a.shipment ? (shipments[a.shipment] ?? null) : null,
            organizationId: org(a.organization),
            amountMinor: a.amountMinor ?? null,
            currency: a.currency ?? null,
            requiredRole: requiredRoleFor(
              {
                kind: a.kind,
                amountMinor: a.amountMinor ?? null,
                belowMarginFloor: a.payload.belowMarginFloor === true,
              },
              DEFAULT_RULES,
            ),
            assignedDepartment: a.department,
            confidence: a.confidence ?? null,
            idempotencyKey: `demo:${a.key}`,
            decidedBy: a.decidedBy ? (ctx.users[a.decidedBy] ?? null) : null,
            decidedAt: opt(a.decided),
            decisionNote: a.decisionNote ?? null,
            edited: a.edited,
            executedAt: a.status === 'executed' ? opt(a.decided) : null,
            traceId,
            createdAt: t(a.created),
          };
        }),
      )
      .returning({ id: s.approvals.id });
    chunk.forEach((a, i) => approvalIds.set(a.key, rows[i]!.id));
  });

  // ---- WhatsApp chats today (the Customer Service Officer's 38, 4 handed to staff) ----
  if (data.chats.length) {
    await tx.insert(s.messages).values(
      data.chats.flatMap((c, i) => [
        {
          tenantId,
          channel: 'whatsapp' as const,
          direction: 'inbound' as const,
          connectionId: ctx.whatsappConnectionId,
          externalId: `demo-wa-in-${i}`,
          fromAddress: c.phone,
          fromName: c.contactName,
          to: [ctx.whatsappNumber],
          bodyText: c.question,
          language: c.language,
          receivedAt: t(c.received),
          organizationId: org(c.organization),
          contactId: contactByPhone.get(c.phone) ?? null,
          status: 'processed' as const,
          conversationState: c.handedOver ? ('handed_over' as const) : ('open' as const),
          createdAt: t(c.received),
        },
        {
          tenantId,
          channel: 'whatsapp' as const,
          direction: 'outbound' as const,
          connectionId: ctx.whatsappConnectionId,
          externalId: `sim:demo-wa-out-${i}`,
          fromAddress: ctx.whatsappNumber,
          to: [c.phone],
          bodyText: c.reply,
          language: c.language,
          sentAt: t(c.sent),
          organizationId: org(c.organization),
          status: 'processed' as const,
          createdAt: t(c.sent),
        },
      ]),
    );
  }

  // ---- customers gone quiet: Monday's check-ins (09 §1.5 Quotes) ----
  if (data.checkins.length) {
    await tx.insert(s.checkinSuggestions).values(
      data.checkins.map((c) => ({
        tenantId,
        organizationId: org(c.organization)!,
        perMonth: c.perMonth,
        usually: c.usually,
        usualLane: c.usualLane,
        lastShipmentAt: t(c.lastShipment),
        daysSinceLast: c.daysSinceLast,
        lostVolume: c.lostVolume,
        draft: c.draft,
        createdAt: t(c.created),
        updatedAt: t(c.created),
      })),
    );
  }

  // ---- receivables ----
  await insertMany(data.customerInvoices, (chunk) =>
    tx.insert(s.customerInvoices).values(
      chunk.map((i) => {
        const issued = t(i.issued);
        return {
          tenantId,
          number: i.number,
          customerId: org(i.customer)!,
          shipmentId: i.shipment ? (shipments[i.shipment] ?? null) : null,
          issueDate: localDateString(issued, ctx.timeZone),
          dueDate: localDateString(new Date(issued.getTime() + i.dueDays * 86_400_000), ctx.timeZone),
          currency: i.currency,
          totalMinor: i.totalMinor,
          balanceMinor: i.balanceMinor,
          status: i.status,
          lines: i.lines ?? [],
          reminderCount: i.reminders?.count ?? 0,
          lastReminderAt: i.reminders ? t(i.reminders.last) : null,
          createdAt: issued,
          ...(i.paid ? { updatedAt: t(i.paid) } : {}),
        };
      }),
    ),
  );

  // ---- memory: examples from edits, rules (confirmed or waiting, D20) ----
  if (data.memory.length) {
    await tx.insert(s.memoryItems).values(
      data.memory.map((m) => {
        const created = t(m.created);
        const confirmed = m.kind === 'rule' && m.confirmedBy ? ctx.users[m.confirmedBy]! : null;
        return {
          tenantId,
          crewRoleKey: m.crewRoleKey,
          promptKey: m.promptKey,
          kind: m.kind,
          title: m.title,
          before: m.before ?? null,
          after: m.after ?? null,
          instruction: m.instruction ?? null,
          scope: m.organization ? { organizationId: org(m.organization)! } : {},
          action: m.action ?? null,
          evidence: m.evidence ?? null,
          active: m.kind === 'example' || confirmed !== null,
          confirmedBy: confirmed,
          confirmedAt: confirmed ? new Date(created.getTime() + 3_600_000) : null,
          useCount: m.useCount,
          lastUsedAt: m.useCount > 0 ? t({ minutes: -90 }) : null,
          createdAt: created,
          updatedAt: created,
        };
      }),
    );
  }

  // ---- supplier invoices and their checks ----
  // The engine's checks (the same rows a live run writes); each seeded status must be a later state of
  // the status the checks give. Open while the invoice is still being decided, resolved after.
  const engine = invoiceChecks(data, (o) => localDateString(t(o), ctx.timeZone));
  for (const [inv, result] of engine) {
    if (!agrees(inv.status, result.status)) {
      throw new Error(
        `Seed invoice ${inv.invoiceNumber} is ${inv.status} but its checks make it ${result.status}`,
      );
    }
  }
  const invoiceIds = new Map<string, string>();
  const seededInvoiceIds = new Map<(typeof data.invoices)[number], string>();
  await insertMany(data.invoices, async (chunk) => {
    const rows = await tx
      .insert(s.supplierInvoices)
      .values(
        chunk.map((inv) => ({
          tenantId,
          supplierId: org(inv.supplier),
          invoiceNumber: inv.invoiceNumber,
          invoiceNumberNormalized: normalizeRef(inv.invoiceNumber),
          invoiceDate: localDateString(t(inv.invoiceDate), ctx.timeZone),
          dueDate: localDateString(
            new Date(t(inv.invoiceDate).getTime() + inv.dueDays * 86_400_000),
            ctx.timeZone,
          ),
          currency: inv.currency,
          subtotalMinor: inv.subtotalMinor,
          vatMinor: inv.vatMinor,
          totalMinor: inv.totalMinor,
          lines: inv.lines.map((l) => ({
            description: l.description,
            qty: l.quantity,
            unit: l.unit ?? null,
            unitPriceMinor: l.unitPriceMinor,
            amountMinor: l.amountMinor,
            vatRate: l.vatRate,
            vatMinor: l.vatRate === null ? null : Math.round((l.amountMinor * l.vatRate) / 100),
            chargeCode: l.chargeCode,
            shipmentRef: null,
          })),
          quoteId: inv.quote ? (quoteIds.get(inv.quote) ?? null) : null,
          supplierTrn: inv.supplierTrn,
          shipmentId: inv.shipment ? (shipments[inv.shipment] ?? null) : null,
          status: inv.status,
          rejectedReason: inv.rejectedReason ?? null,
          receivedAt: t(inv.received),
          checkedAt: t(inv.checked),
          postedAt: opt(inv.posted),
          createdAt: t(inv.received),
        })),
      )
      .returning({ id: s.supplierInvoices.id });
    chunk.forEach((inv, i) => {
      invoiceIds.set(inv.invoiceNumber, rows[i]!.id);
      seededInvoiceIds.set(inv, rows[i]!.id);
    });
  });
  // Checks after every invoice: a duplicate's details point at the earlier invoice's row, which the
  // engine only knows by its number, and that invoice may sit in a later chunk.
  const supplierInvoiceId = new Map(
    data.invoices.map((inv) => [`${inv.supplier}|${inv.invoiceNumber}`, seededInvoiceIds.get(inv)!]),
  );
  await insertMany(data.invoices, async (chunk) => {
    const checkRows = chunk.flatMap((inv) =>
      (engine.get(inv)?.checks ?? []).map((c) => ({
        tenantId,
        kind: c.kind,
        subjectType: 'supplier_invoice' as const,
        subjectId: seededInvoiceIds.get(inv)!,
        result: c.result,
        severity: c.severity,
        status:
          c.result !== 'pass' && (inv.status === 'flagged' || inv.status === 'ready_to_post')
            ? ('open' as const)
            : ('resolved' as const),
        // Settled flags record how and when (the report's "errors caught before payment").
        ...(c.result === 'fail' && inv.resolved
          ? { resolution: 'requested_amendment' as const, resolvedAt: t(inv.resolved) }
          : {}),
        message: c.message,
        details:
          typeof c.details.duplicateOfId === 'string'
            ? {
                ...c.details,
                duplicateOfId: supplierInvoiceId.get(`${inv.supplier}|${c.details.duplicateOfId}`) ?? null,
              }
            : c.details,
        createdAt: t(inv.checked),
      })),
    );
    if (checkRows.length) await tx.insert(s.checks).values(checkRows);
  });
  for (const c of data.checks) {
    await tx.insert(s.checks).values({
      tenantId,
      kind: c.kind,
      subjectType: 'shipment',
      subjectId: shipments[c.shipment]!,
      field: c.field,
      result: c.result,
      severity: c.severity,
      status: c.status,
      resolution: c.status === 'resolved' ? 'corrected_document' : null,
      resolvedAt: c.status === 'resolved' ? t(c.resolved ?? { minutes: -20 }) : null,
      message: c.message,
      details: c.details,
      approvalId: c.shipment === 'KCS-10342' ? (approvalIds.get('mismatch10342') ?? null) : null,
      createdAt: t(c.created),
    });
  }

  // ---- cross-checks computed by the engine: the same rows a live run gives (KCS-10342, B54) ----
  for (const sh of data.shipments) {
    const read = [...sh.requirements.map((r) => r.document), ...sh.otherDocuments].filter(
      (d): d is SeedDocument => Boolean(d?.extraction),
    );
    if (read.length < 2) continue;
    const results = crossCheck(
      [
        ...read.map((d) =>
          sourceFromExtraction({
            id: documentIds.get(d)!,
            docType: d.docType,
            isDraft: d.isDraft ?? false,
            extracted: d.extraction,
          }),
        ),
        sourceFromShipment({
          containers: sh.containers,
          originCode: sh.origin[0],
          destinationCode: sh.destination[0],
          incoterm: sh.incoterm ?? null,
        }),
      ],
      DEFAULT_RULES.documents,
    );
    // Checked a few minutes after the last document arrived.
    const checkedAt = new Date(Math.max(...read.map((d) => t(d.received).getTime())) + 6 * 60_000);
    const approval = data.approvals.find((a) => a.kind === 'resolve_mismatch' && a.shipment === sh.ref);
    await tx.insert(s.checks).values(
      results.map((r) => ({
        tenantId,
        kind: 'doc_crosscheck' as const,
        subjectType: 'shipment' as const,
        subjectId: shipments[sh.ref]!,
        field: r.field,
        result: r.result,
        severity: r.severity,
        status: r.result === 'pass' ? ('resolved' as const) : ('open' as const),
        message: r.message,
        details: checkDetails(r, checkedAt),
        approvalId: r.result === 'fail' && approval ? (approvalIds.get(approval.key) ?? null) : null,
        createdAt: checkedAt,
      })),
    );
  }

  // ---- crew tasks (audit rows) ----
  const now = anchorNow(ctx.anchor);
  const placed = data.tasks.map((task) => ({
    task,
    at: task.clock ? atClock(ctx.anchor, task.at) : t(task.at),
  }));
  const taskRows = placed
    .filter(({ task, at: when }) => !task.clock || when <= now)
    .map(({ task, at: when }) => ({
      tenantId,
      actorType: 'crew' as const,
      actorUserId: null,
      actorRoleKey: task.role,
      action: task.action,
      subjectType: task.subjectType ?? null,
      subjectId: task.subjectRef
        ? (shipments[task.subjectRef] ??
          approvalIds.get(task.subjectRef) ??
          quoteIds.get(task.subjectRef) ??
          task.subjectRef)
        : null,
      summary: task.summary,
      details: task.context ? { context: task.context } : {},
      feed: task.feed ?? false,
      traceId,
      createdAt: when,
    }));
  await insertMany(taskRows, (chunk) => tx.insert(s.auditLog).values(chunk));

  // ---- recorded task traces: Live's lanes, Home's crew cards, Replay (FEATURES-WOW §0.1) ----
  for (const trace of data.traces) {
    const startedAt = t(trace.start);
    const subjectId = trace.subject
      ? trace.subject.type === 'quote'
        ? quoteIds.get(trace.subject.ref)
        : trace.subject.type === 'supplier_invoice'
          ? invoiceIds.get(trace.subject.ref)
          : shipments[trace.subject.ref]
      : undefined;
    const approvalId = trace.approval ? (approvalIds.get(trace.approval) ?? null) : null;
    if (trace.status === 'waiting_approval' && !approvalId)
      throw new Error(`trace: no approval ${trace.approval}`);
    const [task] = await tx
      .insert(s.crewTasks)
      .values({
        tenantId,
        roleKey: trace.role,
        kind: trace.kind,
        title: trace.title,
        planned: Math.max(trace.steps.length, TASK_PLANS[trace.kind]),
        status: trace.status,
        subjectType: trace.subject?.type ?? null,
        subjectId: subjectId ?? null,
        href: approvalId ? `/app/approvals/${approvalId}` : (trace.href ?? null),
        approvalId,
        summary: trace.summary,
        traceId,
        startedAt,
        finishedAt: new Date(startedAt.getTime() + trace.seconds * 1000),
      })
      .returning({ id: s.crewTasks.id });
    const requestId =
      trace.subject?.type === 'quote' ? (quoteMessageIds.get(trace.subject.ref) ?? null) : null;
    await tx.insert(s.taskSteps).values(
      trace.steps.map((step, i) => ({
        tenantId,
        taskId: task!.id,
        seq: i + 1,
        label: step.label,
        stage: step.stage,
        refs:
          step.message && requestId
            ? [{ kind: 'record' as const, type: 'message', id: requestId, label: 'Request' }]
            : [],
        at: new Date(startedAt.getTime() + step.after * 1000),
      })),
    );
  }

  await resolveDrafts(tx, ctx, data, { organizations, shipments, quoteIds, approvalIds });
  return { organizations, shipments };
}

/**
 * The real payloads of the seeded pending approvals (M4): each draft's references become ids and the
 * payload must pass the kind's schema, exactly as a crew member's draft would.
 */
async function resolveDrafts(
  tx: Database,
  ctx: DatasetContext,
  data: DemoDataset,
  ids: {
    organizations: Record<string, string>;
    shipments: Record<string, string>;
    quoteIds: Map<string, string>;
    approvalIds: Map<string, string>;
  },
): Promise<void> {
  const { tenantId } = ctx;
  for (const a of data.approvals) {
    // A decided invoice posting names its invoice by number: linked as a live one is (its subject and
    // ids), so the invoice shows when its posting was declined and why.
    if (!a.draft && a.kind === 'post_supplier_invoice' && typeof a.payload.invoiceNumber === 'string') {
      const [invoice] = await tx
        .select({ id: s.supplierInvoices.id })
        .from(s.supplierInvoices)
        .where(
          and(
            eq(s.supplierInvoices.tenantId, tenantId),
            eq(s.supplierInvoices.invoiceNumber, a.payload.invoiceNumber),
          ),
        )
        .limit(1);
      if (invoice) {
        const payload = { invoiceIds: [invoice.id] };
        await tx
          .update(s.approvals)
          .set({ payload, originalPayload: payload, subjectType: 'supplier_invoice', subjectId: invoice.id })
          .where(eq(s.approvals.id, ids.approvalIds.get(a.key)!));
      }
      continue;
    }
    if (!a.draft) continue;
    const d = a.draft;
    const approvalId = ids.approvalIds.get(a.key)!;
    let quoteId: string | null = null;
    if (d.quote && 'number' in d.quote) quoteId = ids.quoteIds.get(d.quote.number) ?? null;
    if (d.quote && 'pendingOf' in d.quote) {
      const [q] = await tx
        .select({ id: s.quotes.id })
        .from(s.quotes)
        .where(
          and(
            eq(s.quotes.tenantId, tenantId),
            eq(s.quotes.customerId, ids.organizations[d.quote.pendingOf]!),
            eq(s.quotes.status, 'pending_approval'),
          ),
        )
        .limit(1);
      quoteId = q?.id ?? null;
    }
    const message = d.message
      ? {
          channel: 'email' as const,
          fromMailboxId: ctx.mailboxes[d.message.mailbox] ?? null,
          to: d.message.to.map((r) => ({ email: r.email, name: r.name, contactId: null })),
          subject: d.message.subject,
          body: d.message.body,
          language: d.message.language ?? 'en',
        }
      : null;
    let payload: Record<string, unknown>;
    let subject: { type: string; id: string } | null = quoteId ? { type: 'quote', id: quoteId } : null;
    switch (a.kind) {
      case 'send_quote':
        payload = {
          quoteId,
          recommendedOptionId: d.recommendedOptionId ?? null,
          belowMarginFloor: a.payload.belowMarginFloor === true,
          message,
        };
        break;
      case 'send_followup':
        payload = { quoteId, message };
        break;
      case 'send_chase': {
        const [req] = await tx
          .select({ id: s.documentRequirements.id })
          .from(s.documentRequirements)
          .where(
            and(
              eq(s.documentRequirements.tenantId, tenantId),
              eq(s.documentRequirements.shipmentId, ids.shipments[d.requirement!.shipment]!),
              eq(s.documentRequirements.docType, d.requirement!.docType),
            ),
          )
          .limit(1);
        payload = { requirementId: req!.id, message };
        break;
      }
      case 'resolve_mismatch': {
        const shipmentId = ids.shipments[d.mismatch!.shipment]!;
        const open = await tx
          .select({ id: s.checks.id })
          .from(s.checks)
          .where(
            and(
              eq(s.checks.tenantId, tenantId),
              eq(s.checks.subjectId, shipmentId),
              eq(s.checks.status, 'open'),
              eq(s.checks.result, 'fail'),
            ),
          );
        const [doc] = await tx
          .select({ id: s.documents.id })
          .from(s.documents)
          .where(
            and(
              eq(s.documents.tenantId, tenantId),
              eq(s.documents.shipmentId, shipmentId),
              eq(s.documents.docType, d.mismatch!.docType),
            ),
          )
          .limit(1);
        payload = {
          documentId: doc?.id ?? null,
          checkIds: open.map((c) => c.id),
          resolution: 'request_correction',
          message,
        };
        // The document to correct is the subject (B54), so shipment updates do not stop the approval.
        subject = doc ? { type: 'document', id: doc.id } : null;
        break;
      }
      case 'post_supplier_invoice': {
        const rows = await tx
          .select({ id: s.supplierInvoices.id })
          .from(s.supplierInvoices)
          .where(
            and(
              eq(s.supplierInvoices.tenantId, tenantId),
              inArray(s.supplierInvoices.invoiceNumber, d.invoices!),
            ),
          );
        payload = { invoiceIds: rows.map((r) => r.id) };
        if (rows[0] && rows.length === 1) subject = { type: 'supplier_invoice', id: rows[0].id };
        break;
      }
      default:
        throw new Error(`No seed draft resolver for ${a.kind}`);
    }
    const parsed = parsePayload(a.kind, payload);
    if (!parsed.ok) throw new Error(`Seed approval ${a.key}: ${JSON.stringify(parsed.errors)}`);
    await tx
      .update(s.approvals)
      .set({
        payload: parsed.payload as Record<string, unknown>,
        originalPayload: parsed.payload as Record<string, unknown>,
        subjectType: subject?.type ?? null,
        subjectId: subject?.id ?? null,
      })
      .where(eq(s.approvals.id, approvalId));
  }
}

function shipmentValues(
  tenantId: string,
  sh: SeedShipment,
  t: (o: AnchorOffset) => Date,
  opt: (o: AnchorOffset | undefined | null) => Date | null,
  org: (key: string | undefined) => string | null,
  assignedUserId: string,
) {
  return {
    tenantId,
    ref: sh.ref,
    mode: sh.mode,
    direction: sh.direction,
    stage: sh.stage,
    statusFlag: sh.statusFlag,
    currentLocation: sh.currentLocation ?? null,
    customerId: org(sh.customer),
    shipperId: org(sh.shipper),
    consigneeId: org(sh.consignee),
    carrierId: org(sh.carrier),
    partnerAgentId: org(sh.partner),
    originCode: sh.origin[0],
    originName: sh.origin[1],
    destinationCode: sh.destination[0],
    destinationName: sh.destination[1],
    deliveryPlace: sh.deliveryPlace ?? null,
    bookedAt: opt(sh.booked),
    readyAt: opt(sh.ready),
    etd: opt(sh.etd),
    eta: opt(sh.eta),
    atd: opt(sh.atd),
    ata: opt(sh.ata),
    closedAt: opt(sh.closed),
    bookingNo: sh.bookingNo ?? null,
    mblNo: sh.mblNo ?? null,
    hblNo: sh.hblNo ?? null,
    awbNo: sh.awbNo ?? null,
    containers: sh.containers.map((c) => ({ number: c.number, type: c.type, seal: c.seal ?? null })),
    refsNormalized: [
      ...new Set(
        [sh.ref, sh.bookingNo, sh.mblNo, sh.hblNo, sh.awbNo, ...sh.containers.map((c) => c.number)]
          .filter((v): v is string => Boolean(v))
          .map(normalizeRef),
      ),
    ],
    pieces: sh.pieces ?? null,
    packageType: sh.packageType ?? null,
    grossWeightKg: sh.grossWeightKg ?? null,
    volumeCbm: sh.volumeCbm ?? null,
    commodity: sh.commodity ?? null,
    incoterm: sh.incoterm ?? null,
    isHazardous: sh.isHazardous,
    isInsured: sh.isInsured,
    isRegulated: sh.isRegulated,
    weBookedMainFreight: sh.weBookedMainFreight,
    assignedUserId,
    createdAt: opt(sh.booked) ?? t({ minutes: -60 }),
  };
}
