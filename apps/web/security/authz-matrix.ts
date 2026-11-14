// The authorization matrix (10-testing §6.4): every server action and route handler with who may call
// it. It is the one file reviewed at each milestone. `authz-matrix.test.ts` fails when an action or
// route is missing here or does not reach its guard; `e2e/authz.spec.ts` calls every route as each role.
//
// Guards:
// - public: no session (sign-in, password reset, health): `why` says why that is safe.
// - app: a signed-in client user (or an operator viewing as one) through `requireAppUser`; `check` names
//   the role rule the action applies on top (from @marsa/core/roles or the approvals engine).
// - operator: Marsa staff only, through `requireOperator`.
// - addin: the Outlook add-in's bearer token (D24), through `requireAddinUser`.
// - kiosk: the WhatsApp kiosk link (09 §3.8), through `kioskScope`: one demo tenant only.
// - webhook: a provider's call, authenticated by its signature or client state.

export type Guard =
  | { guard: 'public'; why: string }
  | { guard: 'app'; check?: string }
  | { guard: 'operator' }
  | { guard: 'addin' }
  | { guard: 'kiosk' }
  | { guard: 'webhook'; why: string };

const app = (check?: string): Guard => (check ? { guard: 'app', check } : { guard: 'app' });
const operator: Guard = { guard: 'operator' };

export const ACTIONS: Record<string, Guard> = {
  // Queues an eval run (the same as pnpm eval); a live run is the operator's to pay for.
  'app/ops/evals/actions.ts#runEvalAction': operator,
  'app/app/_shell/actions.ts#markNotificationsReadAction': app(),
  // Who decides what: the approvals engine (`canDecide` inside `approveApproval`, D5).
  'app/app/approvals/actions.ts#approveAction': app('decider'),
  'app/app/approvals/actions.ts#rejectAction': app('decider'),
  'app/app/approvals/actions.ts#retryAction': app('decider'),
  'app/app/approvals/actions.ts#markSentAction': app('decider'),
  // Several chases at once, each through the same engine decision as one (02 §2.5.3).
  'app/app/approvals/actions.ts#bulkApproveAction': app('decider'),
  // Drafts a question for approval; nothing is sent by it.
  'app/app/approvals/actions.ts#askCustomerAction': app('decider'),
  // M14: queues the Procurement Officer for a quote priced from rate memory; its requests are approvals.
  'app/app/approvals/actions.ts#askPartnersAction': app('decider'),
  'app/app/approvals/actions.ts#addSupplierAction': app('decider'),
  'app/app/ask/actions.ts#askAction': app(),
  'app/app/ask/actions.ts#helpfulAction': app(),
  'app/app/checks/[id]/actions.ts#acceptDifferenceAction': app(),
  'app/app/checks/[id]/actions.ts#correctFieldAction': app(),
  'app/app/crew/actions.ts#confirmRuleAction': app('decider'),
  'app/app/crew/actions.ts#ignoreRuleAction': app('decider'),
  'app/app/crew/actions.ts#switchRuleAction': app('decider'),
  'app/app/crew/actions.ts#setCrewModeAction': app('canSwitchMode'),
  'app/app/customers/actions.ts#updateCustomerAction': app('canRecordQuoteOutcome'),
  'app/app/customers/actions.ts#createCustomerAction': app('canRecordQuoteOutcome'),
  'app/app/inbox/[id]/actions.ts#linkEmailAction': app(),
  'app/app/inbox/[id]/actions.ts#dismissEmailAction': app(),
  'app/app/inbox/[id]/actions.ts#retryEmailAction': app(),
  'app/app/invoices/actions.ts#postAllAction': app('decider'),
  'app/app/invoices/actions.ts#postCorrectedAction': app('decider'),
  'app/app/invoices/actions.ts#askSupplierAction': app('decider'),
  'app/app/invoices/actions.ts#uploadInvoiceAction': app(),
  'app/app/quotes/actions.ts#markWonAction': app('canRecordQuoteOutcome'),
  'app/app/quotes/actions.ts#markLostAction': app('canRecordQuoteOutcome'),
  // Prices an expired, unsent quote again from its request; the draft still goes to Approvals.
  'app/app/quotes/actions.ts#repriceAction': app('canRecordQuoteOutcome'),
  'app/app/quotes/[id]/procurement-actions.ts#getFreshRatesAction': app('canRecordQuoteOutcome'),
  'app/app/quotes/[id]/procurement-actions.ts#addReplyAction': app('canRecordQuoteOutcome'),
  'app/app/quotes/[id]/procurement-actions.ts#useOfferAction': app('canRecordQuoteOutcome'),
  'app/app/quotes/[id]/procurement-actions.ts#replanAction': app('canRecordQuoteOutcome'),
  'app/app/quotes/[id]/procurement-actions.ts#changeContactAction': app('canRecordQuoteOutcome'),
  // Disruption Watch (M16): any of the company's team adds an advisory or asks for its drafts; the
  // notices and revised quotes still wait in Approvals.
  'app/app/advisories/actions.ts#addAdvisoryAction': app('isClientRole'),
  'app/app/advisories/actions.ts#draftNoticesAction': app('isClientRole'),
  'app/app/advisories/actions.ts#readAgainAction': app('isClientRole'),
  'app/app/quotes/actions.ts#newQuoteAction': app(),
  'app/app/quotes/actions.ts#dismissSuggestionAction': app(),
  'app/app/quotes/actions.ts#reviewCheckinAction': app(),
  'app/app/quotes/actions.ts#dismissCheckinAction': app(),
  'app/app/reports/actions.ts#sendReportAction': app('hasAtLeast'),
  // Results to the owner's WhatsApp through internalNotify; a manager or the owner only (FEATURES-WOW §4).
  'app/app/results/actions.ts#sendResultsToOwnerAction': app('hasAtLeast'),
  'app/app/reports/actions.ts#writeReportAction': app('hasAtLeast'),
  // Settings sections go through `saveSection`, which applies `canEditSettings` per section.
  'app/app/settings/approvals/actions.ts#saveApprovalsAction': app('saveSection'),
  'app/app/settings/brief/actions.ts#saveBriefAction': app('saveSection'),
  'app/app/settings/tracking/actions.ts#saveTrackingAction': app('saveSection'),
  // Composes today's brief for the person asking only.
  'app/app/settings/brief/actions.ts#sendTestBriefAction': app(),
  // A person's own profile: the action only ever updates the signed-in user.
  'app/app/settings/profile/actions.ts#updateProfileAction': app(),
  'app/app/settings/connections/actions.ts#addMailboxAction': app('requireOwner'),
  'app/app/settings/connections/actions.ts#setMailboxActiveAction': app('requireOwner'),
  // M14: reads a connected mailbox's past emails for rate memory (sales rights, like rate sheets).
  'app/app/settings/connections/actions.ts#startBackfillAction': app('canEditSettings'),
  'app/app/settings/rate-sheets/memory-actions.ts#confirmObservationsAction': app('canEditSettings'),
  'app/app/settings/rate-sheets/memory-actions.ts#dismissObservationsAction': app('canEditSettings'),
  'app/app/settings/rate-sheets/memory-actions.ts#saveRateMemorySettingsAction': app('canEditSettings'),
  'app/app/settings/crew/actions.ts#saveCoordinatorAction': app('canEditSettings'),
  'app/app/settings/data/actions.ts#saveRetentionAction': app('saveSection'),
  'app/app/settings/documents/actions.ts#saveDocumentsAction': app('saveSection'),
  'app/app/settings/invoices/actions.ts#saveMappingsAction': app('canEditSettings'),
  'app/app/settings/invoices/rules-actions.ts#saveInvoiceRulesAction': app('saveSection'),
  'app/app/settings/knowledge/actions.ts#addSourceAction': app('editor'),
  'app/app/settings/knowledge/actions.ts#deleteSourceAction': app('editor'),
  'app/app/settings/knowledge/actions.ts#rereadSourceAction': app('editor'),
  'app/app/settings/local-charges/actions.ts#saveLocalChargeAction': app('canEditSettings'),
  'app/app/settings/local-charges/actions.ts#deleteLocalChargeAction': app('canEditSettings'),
  'app/app/settings/partners/actions.ts#savePartnerAction': app('canEditSettings'),
  // A supplier's contacts (B271): the same rights as the partner list.
  'app/app/suppliers/[id]/actions.ts#saveContactAction': app('canEditSettings'),
  'app/app/suppliers/[id]/actions.ts#setContactActiveAction': app('canEditSettings'),
  'app/app/suppliers/[id]/actions.ts#setDefaultContactAction': app('canEditSettings'),
  'app/app/suppliers/[id]/actions.ts#setContactsPerLegAction': app('canEditSettings'),
  'app/app/suppliers/[id]/actions.ts#decideSuggestionAction': app('canEditSettings'),
  'app/app/settings/partners/actions.ts#saveProcurementAction': app('canEditSettings'),
  'app/app/settings/partners/actions.ts#removePartnerAction': app('canEditSettings'),
  'app/app/settings/partners/actions.ts#importPartnersAction': app('canEditSettings'),
  'app/app/settings/pricing/actions.ts#savePricingAction': app('canEditSettings'),
  'app/app/settings/pricing/actions.ts#saveMarginRuleAction': app('canEditSettings'),
  'app/app/settings/pricing/actions.ts#deleteMarginRuleAction': app('canEditSettings'),
  'app/app/settings/rate-sheets/actions.ts#uploadRateSheetAction': app('canEditSettings'),
  'app/app/settings/rate-sheets/actions.ts#importRateSheetAction': app('canEditSettings'),
  'app/app/settings/rate-sheets/actions.ts#deleteTemplateAction': app('canEditSettings'),
  'app/app/settings/rate-sheets/actions.ts#expireRateSheetAction': app('canEditSettings'),
  'app/app/settings/team/actions.ts#inviteUserAction': app('canManageTeam'),
  'app/app/settings/team/actions.ts#resendInviteAction': app('canManageTeam'),
  'app/app/settings/team/actions.ts#updateUserAction': app('canManageTeam'),
  'app/app/settings/team/actions.ts#setUserActiveAction': app('canManageTeam'),
  'app/app/shipments/[ref]/actions.ts#checkMoneyAction': app(),
  // A note on the timeline; anyone in the team who sees the shipment may write one.
  'app/app/shipments/[ref]/actions.ts#addNoteAction': app(),
  // The document viewer: anyone in the team who sees the shipment verifies or waives its documents.
  'app/app/shipments/[ref]/documents/[id]/actions.ts#verifyDocumentAction': app(),
  'app/app/shipments/[ref]/documents/[id]/actions.ts#waiveRequirementAction': app(),
  'app/app/shipments/new/actions.ts#createShipmentAction': app(),
  'app/app/tenders/actions.ts#uploadTenderAction': app('canWorkTenders'),
  'app/app/tenders/actions.ts#confirmMappingAction': app('canWorkTenders'),
  'app/app/tenders/actions.ts#editPriceAction': app('canWorkTenders'),
  'app/app/tenders/actions.ts#sendGapsAction': app('canWorkTenders'),
  'app/app/tenders/actions.ts#prepareSubmissionAction': app('canWorkTenders'),
  'app/app/tenders/actions.ts#retryTenderAction': app('canWorkTenders'),
  'app/app/tenders/actions.ts#startTenderFromEmailAction': app('canWorkTenders'),
  'app/demo/whatsapp/actions.ts#kioskInboundAction': { guard: 'kiosk' },
  'app/login/actions.ts#loginAction': { guard: 'public', why: 'Signing in: rate limited, generic errors.' },
  'app/login/actions.ts#microsoftLoginAction': { guard: 'public', why: 'Starts the Microsoft sign-in.' },
  'app/login/actions.ts#demoLoginAction': {
    guard: 'public',
    why: 'Demo sign-in: refused unless the server runs a demo and the account is a demo user.',
  },
  'app/login/actions.ts#signOutAction': {
    guard: 'public',
    why: 'Signing out ends only the caller’s session.',
  },
  'app/login/password-actions.ts#requestPasswordResetAction': {
    guard: 'public',
    why: 'Same answer whether the address exists or not; rate limited.',
  },
  'app/login/password-actions.ts#resetPasswordAction': {
    guard: 'public',
    why: 'Needs a valid one-time token.',
  },
  'app/login/password-actions.ts#acceptInviteAction': { guard: 'public', why: 'Needs a valid invite token.' },
  'app/ops/actions.ts#startImpersonationAction': operator,
  'app/ops/actions.ts#stopImpersonationAction': operator,
  'app/ops/actions.ts#setOpsTenantAction': operator,
  'app/ops/actions.ts#checkForwardingAction': operator,
  'app/ops/ai-calls/[id]/actions.ts#replayAction': operator,
  'app/ops/ai-calls/[id]/actions.ts#addToGoldenSetAction': operator,
  'app/ops/demo/actions.ts#showFullPackageAction': operator,
  'app/ops/demo/actions.ts#backToGrowthAction': operator,
  'app/ops/demo/actions.ts#resetDemoAction': operator,
  'app/ops/demo/actions.ts#shiftDemoAction': operator,
  'app/ops/demo/actions.ts#setAiModeAction': operator,
  'app/ops/demo/actions.ts#setReplyPaceAction': operator,
  'app/ops/demo/actions.ts#setCrewPausedAction': operator,
  'app/ops/demo/actions.ts#clearOutboxAction': operator,
  // B280: the live demo inbox (demo tenants only, checked in the action).
  'app/ops/demo/inbox-actions.ts#openDemoInboxAction': operator,
  'app/ops/demo/inbox-actions.ts#closeDemoInboxAction': operator,
  'app/ops/demo/inbox-actions.ts#saveExtraSendersAction': operator,
  'app/ops/demo/actions.ts#advanceTimeAction': operator,
  'app/ops/demo/scenario-actions.ts#runScenarioAction': operator,
  'app/ops/demo/scenario-actions.ts#tryOwnRfqAction': operator,
  'app/ops/demo/whatsapp/actions.ts#simulateInboundAction': operator,
  'app/ops/demo/whatsapp/actions.ts#createKioskLinkAction': operator,
  'app/ops/demo/whatsapp/actions.ts#revokeKioskLinksAction': operator,
  'app/ops/demo/whatsapp/actions.ts#sendBriefNowAction': operator,
  'app/ops/errors/actions.ts#setErrorGroupAction': operator,
  'app/ops/jobs/actions.ts#retryJobsAction': operator,
  'app/ops/jobs/actions.ts#cancelJobAction': operator,
  'app/ops/tenants/actions.ts#createTenantAction': operator,
  'app/ops/tenants/actions.ts#setPackageAction': operator,
  'app/ops/tenants/actions.ts#setCrewModeOpsAction': operator,
  'app/ops/tenants/actions.ts#saveOperatorSettingsAction': operator,
  'app/ops/tenants/actions.ts#setAiBudgetAction': operator,
  'app/ops/tenants/actions.ts#saveConnectionAction': operator,
  'app/ops/tenants/actions.ts#saveForwardingAction': operator,
  'app/ops/tenants/actions.ts#saveCompanyDomainsAction': operator,
  'app/ops/tenants/actions.ts#disconnectAction': operator,
  'app/ops/tenants/actions.ts#inviteTenantUserAction': operator,
  'app/ops/tenants/actions.ts#inviteLinkAction': operator,
  'app/ops/tenants/actions.ts#runGoldenTestAction': operator,
  // M14: past emails read again, and the shadow-run report (nothing is sent).
  'app/ops/tenants/actions.ts#reextractRatesAction': operator,
  'app/ops/tenants/actions.ts#shadowRunAction': operator,
  // B225: a company's deletion, scheduled 7 days on (operator password), and its cancellation.
  'app/ops/tenants/actions.ts#scheduleTenantDeletionAction': operator,
  'app/ops/tenants/actions.ts#cancelTenantDeletionAction': operator,
  'app/ops/traces/actions.ts#pinTraceAction': operator,
  'app/ops/traces/actions.ts#rerunJobAction': operator,
};

/** Route handlers by `file#METHOD`, with the roles that get a 2xx in `e2e/authz.spec.ts`. */
export const ROUTES: Record<string, Guard> = {
  'app/addin/manifest.xml/route.ts#GET': { guard: 'public', why: 'The add-in manifest: no data.' },
  'app/api/health/route.ts#GET': { guard: 'public', why: 'Liveness: version only.' },
  'app/api/health/ready/route.ts#GET': { guard: 'public', why: 'Readiness: check names and states only.' },
  'app/api/auth/[...nextauth]/route.ts#GET': {
    guard: 'public',
    why: 'Auth.js callbacks: CSRF and state checked.',
  },
  'app/api/auth/[...nextauth]/route.ts#POST': {
    guard: 'public',
    why: 'Auth.js callbacks: CSRF and state checked.',
  },
  'app/api/addin/message/route.ts#GET': { guard: 'addin' },
  'app/api/addin/approve/route.ts#POST': { guard: 'addin' },
  'app/api/addin/escalate/route.ts#POST': { guard: 'addin' },
  'app/api/addin/insert/route.ts#POST': { guard: 'addin' },
  'app/api/addin/process/route.ts#POST': { guard: 'addin' },
  'app/api/connect/microsoft/start/route.ts#GET': app('canManageTeam'),
  'app/api/connect/microsoft/callback/route.ts#GET': app('canManageTeam'),
  'app/api/files/[id]/route.ts#GET': app(),
  // M14 "Import past emails": a client user with sales rights, or the operator for a company they name.
  'app/api/files/imports/route.ts#POST': app('canEditSettings'),
  // M14: the operator downloads a company's shadow-run report.
  'app/api/files/ops/[tenantId]/[id]/route.ts#GET': operator,
  // The crew's live events (FEATURES-WOW §0.2): the signed-in user's tenant only, never an operator's.
  'app/api/live/route.ts#GET': app(),
  'app/api/live/incoming/route.ts#GET': app(),
  'app/api/webhooks/graph/route.ts#POST': { guard: 'webhook', why: 'Microsoft Graph: clientState checked.' },
  'app/api/webhooks/whatsapp/route.ts#GET': {
    guard: 'webhook',
    why: 'Meta subscription check: verify token.',
  },
  'app/api/webhooks/whatsapp/route.ts#POST': {
    guard: 'webhook',
    why: 'Meta signature (X-Hub-Signature-256) checked.',
  },
  'app/app/reports/[period]/pdf/route.ts#GET': app(),
  'app/app/results/pdf/route.ts#GET': app(),
  'app/app/search/results/route.ts#GET': app(),
  'app/app/settings/rate-sheets/[id]/errors/route.ts#GET': app(),
  'app/app/settings/audit/export/route.ts#POST': app("user.role !== 'manager'"),
  'app/app/settings/data/export/route.ts#POST': app("user.role !== 'owner'"),
  'app/app/shipments/export/route.ts#GET': app(),
  'app/app/tenders/[id]/output/route.ts#GET': app(),
  'app/ops/audit/export/route.ts#GET': operator,
};
