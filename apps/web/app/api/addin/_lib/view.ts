import 'server-only';
import { documentTitle } from '@marsa/core/shipments';
import type { DocType, Mode } from '@marsa/core/enums';
import { modeLabel, routeLabel } from '@marsa/core/shipments';
import {
  addinRepo,
  documentsRepo,
  filesRepo,
  quotesRepo,
  tenantsRepo,
  usersRepo,
  type TenantDb,
} from '@marsa/db';
import { businessNow } from '@/lib/server';
import type { AddinUser } from '@/lib/addin-auth';
import { messageHeader, quotePanel, type AddinPanel } from './panel';

/** Everything the pane shows for the open email, from the signed-in user's company only. */
export async function loadPanel(
  scope: TenantDb,
  user: AddinUser,
  internetMessageId: string,
): Promise<AddinPanel | { state: 'unknown' }> {
  const m = await addinRepo.messageByInternetId(scope, internetMessageId);
  if (!m) return { state: 'unknown' };
  const [found, files, team, tenant] = await Promise.all([
    addinRepo.quoteForMessage(scope, m.id),
    filesRepo.filesOfMessage(scope, m.id),
    usersRepo.listUsers(scope),
    tenantsRepo.getTenant(scope),
  ]);
  let quote: AddinPanel['quote'] = null;
  if (found) {
    const [detail, checks] = await Promise.all([
      quotesRepo.getQuoteDetail(scope, found.quoteId),
      quotesRepo.checksFor(scope, 'quote', found.quoteId),
    ]);
    if (detail) {
      quote = quotePanel(
        {
          id: detail.id,
          number: detail.number,
          mode: detail.mode,
          originCode: detail.originCode,
          destinationCode: detail.destinationCode,
          originName: detail.originName,
          destinationName: detail.destinationName,
          customerName: detail.customerName,
          cargo: detail.cargo as Record<string, unknown>,
          chargeableWeightKg: detail.chargeableWeightKg,
          options: detail.options,
        },
        { approval: found.approval, receivedAt: m.receivedAt, checks },
      );
    }
  }
  const documents = await Promise.all(
    files.map(async (f) => ({
      filename: f.filename,
      types: (await documentsRepo.documentsOfFile(scope, f.id))
        .filter((d) => d.docType)
        .map((d) => documentTitle(d.docType as DocType, d.isDraft, String(d.docType).replace(/_/g, ' '))),
    })),
  );
  // Not a quote: the shipment's checks that still need someone (02 §2.15 compact view).
  const shipmentChecks =
    !quote && m.shipmentId
      ? (await quotesRepo.checksFor(scope, 'shipment', m.shipmentId))
          .filter((c) => c.result !== 'pass')
          .slice(0, 5)
          .map((c) => ({
            result: c.result === 'fail' ? ('fail' as const) : ('warn' as const),
            message: c.message,
          }))
      : [];
  return {
    state: 'known',
    message: messageHeader(m, { now: await businessNow(scope), timeZone: tenant.timezone }),
    shipment: m.shipmentRef
      ? {
          ref: m.shipmentRef,
          title: [
            m.shipmentMode ? modeLabel(m.shipmentMode as Mode, [], null, 'compact') : null,
            m.shipmentOrigin || m.shipmentDestination
              ? routeLabel(m.shipmentOrigin, m.shipmentDestination)
              : null,
          ]
            .filter(Boolean)
            .join(' · '),
          stage: String(m.shipmentStage ?? '').replace(/_/g, ' '),
        }
      : null,
    quote,
    documents,
    checks: shipmentChecks,
    // "Escalate" goes to a manager or the owner other than the person asking.
    managers: team
      .filter((u) => u.isActive && u.id !== user.id && (u.role === 'manager' || u.role === 'owner'))
      .map((u) => ({ id: u.id, name: u.name })),
  };
}
