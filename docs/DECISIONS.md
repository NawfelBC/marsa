# Decisions

This file records decisions that resolve ambiguities. The entries below were made during the handover review and are **authoritative**: if any other document still says something different, this file wins. Add your own entries below as you build (date, decision, reason).

## Handover decisions (2026-10-25)

### Money and pricing
- **D1. Quote rounding.** Sell lines are computed in fils without rounding. Each option total is rounded to the nearest `roundSellTo` (default AED 1), half up. The rounding difference is absorbed into the base freight line so lines always sum to the total. Margin = rounded total − cost total. Q-1194: 5,102 × 1.14 = 5,816.28 → **AED 5,816** (margin 714); 5,870 × 1.14 = 6,691.80 → **AED 6,692** (margin 822).
- **D2. Two percentages.** `markup_percent = margin / cost` (quotes, margin floor). `gross_margin_percent = margin / sell` (shipment financials, reports). Screens always label which one they show.
- **D3. Q-1194 seed rows.** The DXB→FRA air rates are seeded exactly as listed in `09-demo.md` §1.5 (all weight breaks, so the break-point rule cannot pick a cheaper higher break). The only AEDXB air-export local charge is origin handling AED 350. There is no memory rule about the 350; memory examples in the seed concern wording/formatting only.

### Sending and approvals
- **D4. Two kinds of sending.** *External sends* (to customers, carriers, partners, suppliers, accounting systems, TMS) happen **only** in the approval executor. *Internal sends* (to the tenant's own users and to the operator: morning brief, weekly report, owner WhatsApp conversation, in-app notifications, invites, password resets, operator alerts) go through one module, `internalNotify`, and never reach external recipients. The guard test asserts: external adapter send/post methods are referenced only from the executor; `internalNotify` only accepts recipients who are users of the tenant or operators.
- **D5. System email.** A `SystemMailer` adapter (SMTP; Azure Communication Services Email in production; Mailpit in dev; fake in tests) with env `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`. Used only by `internalNotify`.
- **D6. Owner approval by WhatsApp** always needs a confirmation step: owner says "approve the Al Majid quote" → Marsa replies "Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading" → only "YES" (within 10 minutes, within the owner's approval limit) approves it. Intent parsing is AI (`brief.parse_owner_reply`); the match to a specific approval and the limit check are code.
- **D7. Customer Service Officer replies are external sends.** By default each WhatsApp reply is an approval (fast approve from mobile). Operator-locked policies can unlock automatic replies per category: `concierge.autoReplyStatus` and `concierge.instantPrices` (both off and locked in v1; the demo shows them as locked).
- **D8. What is in the approvals queue at a time.** Fail-level mismatches create `resolve_mismatch` approvals; warn-level mismatches only appear on the Document check screen and shipment page. Clean supplier invoices are collected into **one** batch approval per day ("Post 14 checked invoices"), created at the tenant's `invoiceBatchTime` (default 16:00); flagged invoices get individual approvals. Dormant-customer check-ins are drafted on Mondays. The seed in `09-demo.md` §1.5 lists exactly the 7 pending approvals at the demo anchor and states what happened to everything else.
- **D9. Crew modes.** Clients (owner/manager) can switch a crew member between `off` and `draft_only`, or down from `normal`. Moving to `normal` requires the operator and a passing tenant golden test (`06-ai-layer.md` §14). Demo tenants (`is_demo`) are exempt. `draft_only`: approving marks the approval `copied` and sends nothing.
- **D10. Approval status `cancelled`** is added (e.g. a chase no longer needed because the document arrived, a reminder for an invoice that got paid). `expired` is only for time-outs.

### Metrics
- **D11. "Today".** The Mission Control hero number ("571 tasks since 07:00") counts from the tenant's `workdayStart`. Crew cards and "Checked today" count from 00:00 local. The Mission Control mockup labels say which.
- **D12. "Crew members working"** = hired (enabled, not `off`) crew members with at least one task in the last 60 minutes. Demo: 9 hired, 8 working.
- **D13. "Shipments needing attention"** = `status_flag ≠ ok` **or** has a pending approval tied to the shipment. Sorted by urgency; Mission Control shows the top 4.
- **D14. "Money flagged"** = sum over open invoice checks of the money at stake: arithmetic gap, overcharge vs expected cost, full invoice total for a suspected duplicate. VAT/TRN-format issues count separately as "VAT at risk", not in money flagged.
- **D15. Approved without edits** = approvals in `executed` or `copied` whose final payload equals the original payload, divided by all decided approvals (approved + rejected) in the period. One definition, used everywhere.
- **D16. Brief period.** Each brief covers everything since the previous brief's period ended (Monday's brief covers Friday to Sunday).

### AI layer
- **D17. Prompt keys, tiers and schemas** are defined only in `06-ai-layer.md` §10. Other docs refer to those keys. Added prompts: `invoice.map_charge_codes`, `quote.classify_outcome`, `brief.parse_owner_reply`, `knowledge.rewrite_query`, `mismatch.draft_correction`, `quote.draft_question`, `invoice.draft_supplier_query`, `tender.draft_cover`, `memory.propose_rule`, `document.ocr_text`.
- **D18. Confidence thresholds** are defined only in `06-ai-layer.md` §8.3 (≥ 0.85 accepted; 0.60–0.85 used but mismatches are `warn`; < 0.60 not used → `needs_review`).
- **D19. Evaluation sets and thresholds** are defined only in `10-testing.md` §4: critical fields (numbers, references, parties) ≥ 98%; classification and other fields ≥ 95%.
- **D20. Memory.** Examples from edits are active immediately (max 3 injected per call). Rules are proposed (by `memory.propose_rule` or manually) and need confirmation by a manager or the operator before becoming active.
- **D21. Offline fixtures survive date shifts.** Before hashing inputs for fixtures, anchor-relative dates are rewritten as offsets from the demo anchor (e.g. `{{anchor+2d}}`). A test replays every demo scenario after shifting the anchor by ±30 days.
- **D22. Budget.** At 80%: operator alert. At 100%: high-priority prompts continue, low-priority work is queued. At 150%: hard stop with an operator alert. (`06-ai-layer.md` §12.)

### Channels and auth
- **D23. Auth sessions.** Auth.js with the **JWT** session strategy (required for the Credentials provider). On every request the server loads the user by id and checks `is_active`, role, tenant and `session_version`. Incrementing `session_version` signs the user out everywhere.
- **D24. Outlook add-in auth** uses a token, not cookies. The Office dialog signs in at `/login?addin=1` and returns a short-lived signed token through `Office.context.ui.messageParent`. The task pane keeps it in memory and calls `/api/addin/*` with a bearer header. The token can be refreshed through the dialog. The main app cookies stay `SameSite=Lax`.
- **D25. WhatsApp brief template.** The approved Meta template has a fixed body with fixed lines. Variables are single-line values only (numbers, short decision titles, no line breaks). The AI may phrase only the short decision titles. Free-form follow-ups happen only inside the 24-hour session window after the owner replies.

### Data and names
- **D26. Document requirement templates** live only in `03-freight-domain.md` §8. They use valid shipment stages plus a `due_offset`. Added `doc_type` values: `booking_confirmation`, `road_consignment_note`, `insurance_certificate`, `shipping_instructions`, `export_declaration`, `permit`.
- **D27. Valid demo container numbers:** `MSKU4821930`, `MSCU6612083`. The mockup numbers `MSKU4821937` and `MSCU6612084` are negative test cases (they fail the check digit).
- **D28. Rate request subject tag** is `[RR-<id>]`. `MR-` is reserved for trace short codes.
- **D29. Names.** Integration test command `pnpm test:integration`. Fixture recording `AI_FAKE_MODE=record` via `pnpm fixtures:record`, stored in `packages/fixtures/recordings/`. AI cost table `packages/ai/src/cost.ts` (overridable by `AI_PRICING_JSON`). Reference parsers `packages/core/src/refs/`. Retention env `AI_CALLS_RETENTION_DAYS`. Tenant settings key `settings.baseline`. Data location sentence is one constant `DATA_LOCATION_STATEMENT` in `packages/core/src/copy.ts`: "Your data is stored in the UAE. The AI providers we use don't keep it for training."
- **D30. Weekly report languages.** The weekly report is produced in English and Arabic (owner's choice of which to receive, both stored), as in the signed-off product description.
- **D31. Role wording.** Every crew member line in the UI says it *assists* a team. Core tenants see unbilled-cost hints as view-only (the action belongs to the Full-package Cost Controller).
- **D32. Vector search.** Use pgvector ≥ 0.8 with `hnsw.iterative_scan` enabled (or over-fetch then filter) so tenant-filtered searches return enough rows.
