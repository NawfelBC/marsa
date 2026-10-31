# 05 — Data model

PostgreSQL via Drizzle. Where this document and `docs/DECISIONS.md` differ, DECISIONS.md wins. This is the target model; refine names/columns if needed, but keep the concepts and record changes in `docs/DECISIONS.md`.

## Conventions

- Primary keys: `id uuid default gen_random_uuid()`.
- Every tenant-owned table: `tenant_id uuid not null references tenants(id)`, indexed; composite uniques include `tenant_id`.
- Timestamps: `created_at timestamptz not null default now()`, `updated_at` where rows change (trigger or ORM hook).
- **Money:** integer minor units (`amount_minor bigint`) + `currency char(3)`. AED has 2 decimals (fils). Never use floats for money. Formatting lives in `packages/core/format`.
- **Weights/volumes:** `numeric(12,3)` (kg, cbm). Dimensions in cm `numeric(10,2)`.
- **Enums:** Postgres enums or `text` + zod enum; enum values defined once in `packages/core/src/enums.ts` and reused.
- **Human-readable references** per tenant with prefixes and counters: shipments `KCS-10318` (prefix per tenant), quotes `Q-1194`, approvals `A-…` internal only. Use a `sequences(tenant_id, name, next_value)` table with row locking.
- **Evidence fields:** wherever AI extracted a value, store `{ value, confidence (0–1), source: { fileId?, messageId?, page?, quote?, bbox? } }` so the UI can highlight the source (see Approvals and Document check mockups).
- Soft delete only where stated (`archived_at`). Audit log is append-only.

## Tables

### Tenancy, users, configuration

**tenants** — `id, name, slug (unique), legal_name, country ('AE'), timezone ('Asia/Dubai'), currency ('AED'), ref_prefix ('KCS'), package ('core'|'growth'|'full'), is_demo bool, settings jsonb (validated by RulesSchema, see 02-features §Settings), ai_config jsonb ({ provider, models: {fast, smart, embed}, monthlyBudgetUsd, offline: bool }), created_at, updated_at`

**users** — `id, tenant_id NULL (null only for operators), email (unique), name, role ('owner'|'manager'|'staff'|'operator'), department ('operations'|'sales'|'finance'|'management'|null), password_hash NULL, entra_oid NULL, whatsapp_phone NULL (E.164), locale ('en'), approval_limit_minor NULL (overrides role default), salutation NULL (e.g. "Mr. Khalid"), session_version int default 1 (increment to sign out everywhere, D23), is_active, last_login_at, created_at`

Auth.js tables per the Drizzle adapter: `accounts` (Entra OAuth links) and `verification_tokens`. Sessions use the JWT strategy (D23), so no sessions table is required.

**tenant_crew** — one row per tenant per crew role. `tenant_id, role_key (see crew catalogue), enabled bool, mode ('off'|'draft_only'|'normal'), settings jsonb (role-specific, zod-validated), enabled_at`. Unique `(tenant_id, role_key)`.

Crew catalogue (static, in `packages/core/src/crew.ts`): `operations_coordinator, documentation_officer, shipment_controller, accounts_payable_officer, chief_of_staff, pricing_officer, procurement_officer, sales_coordinator, customer_service_officer, cost_controller, credit_controller, tender_analyst, knowledge_officer` with title, department, package, icon, one-line job, "assists your … team" line.

**connections** — `tenant_id, kind ('outlook'|'gmail'|'whatsapp'|'zoho_books'|'tms_export'|'tms_mock'|'demo_email'|'whatsapp_simulator'|'forwarding'), status ('connected'|'error'|'disconnected'), display_name, config jsonb, credentials_encrypted bytea NULL, last_sync_at, last_error, created_at`. A `forwarding` connection (B102) has `config = {address, allowedSenderDomains[], allowedSenderAddresses[]}`; `lower(config->>'address')` is unique across tenants.

**forwarding_mailbox_state** (not tenant-owned, B102) — `account PK, uid_validity, last_uid, last_run_at, last_error, updated_at`: the shared forwarding mailbox's IMAP cursor.

**forwarding_rejections** (not tenant-owned, B102) — `id, account, uid, uid_validity, reason, detail, from_address, subject, alias, created_at`, unique on `(account, uid_validity, uid)`: forwarded emails moved to Rejected, for the operator console. Nothing of a rejected email is stored in a tenant.

**mailboxes** — `tenant_id, connection_id, address, purpose ('operations'|'quotes'|'accounts'|'general'), sync_cursor text NULL, is_active`

**schedules** — per-tenant overrides for cron jobs. `tenant_id, job_key, cron, timezone, enabled`

**sequences** — `tenant_id, name, next_value bigint`. Unique `(tenant_id, name)`.

### Parties

**organizations** — customers and counterparties. `tenant_id, name, roles text[] (all roles it plays), flags jsonb (see additions below), kind ('customer'|'shipper'|'consignee'|'carrier'|'partner_agent'|'supplier'|'other'), trn NULL (UAE tax number), country, city, emails text[], phones text[], whatsapp_phone NULL, payment_terms_days NULL, credit_limit_minor NULL, preferred_language ('en'|'ar'), notes, tags text[], tms_ref NULL, accounting_ref NULL, archived_at`. An organization can play several roles; `kind` is the primary one and `roles text[]` lists all.

**contacts** — `tenant_id, organization_id, name, email, phone, whatsapp_phone, role_title, is_primary`

### Communication

**messages** — every inbound/outbound email and WhatsApp message. `tenant_id, channel ('email'|'whatsapp'), direction ('inbound'|'outbound'), mailbox_id NULL, connection_id, external_id, thread_external_id NULL, thread_id (our thread grouping), from_address, from_name, to text[], cc text[], subject, body_text, body_html_sanitized NULL, language ('en'|'ar'|'mixed'|null), received_at / sent_at, classification ('quote_request'|'booking'|'shipment_update'|'document_submission'|'supplier_invoice'|'rate_reply'|'customer_query'|'complaint'|'payment'|'internal'|'marketing'|'other'|'quote_sent'|null; `quote_sent` is set by code on an outbound past email that is a priced quote, M14), classification_confidence, organization_id NULL, contact_id NULL, shipment_id NULL, link_method ('reference_match'|'thread'|'ai'|'manual'|null), link_confidence, status ('new'|'processed'|'needs_review'|'ignored'|'failed'), processing_error NULL, raw_storage_key NULL, forwarded_by_address NULL, forwarded_by_name NULL (B102: the staff member who forwarded it; from_* is then the original sender), source ('live'|'history'|'upload', default 'live', indexed: M14, only `live` reaches the crew), import_id NULL (the history import that stored it), ai_call_ids uuid[]`. Unique `(tenant_id, connection_id, external_id)`. Past emails (`history` from a mailbox backfill, `upload` from an export under the tenant's `mail_import` connection) are kept out of the inbox, its counts, the outbox and the outbound limits.

**files** — `tenant_id, storage_key, filename, mime_type, size_bytes, sha256, page_count NULL, source ('email_attachment'|'whatsapp'|'upload'|'generated'), message_id NULL, uploaded_by NULL, created_at`. Unique `(tenant_id, sha256)` is NOT enforced (same file may arrive twice); duplicates are detected by checks instead.

### Shipments

**shipments** — `tenant_id, ref (e.g. KCS-10318, unique per tenant), mode ('sea_fcl'|'sea_lcl'|'air'|'road'), direction ('import'|'export'|'cross_trade'), stage (see state machine below), status_flag ('ok'|'attention'|'blocked'), customer_id, shipper_id, consignee_id, carrier_id, partner_agent_id, origin_code (UN/LOCODE e.g. CNNGB), origin_name, destination_code, destination_name, via_code NULL, etd, eta, atd, ata, booking_no, mbl_no, hbl_no, awb_no, hawb_no, containers jsonb ([{ number, type: '20GP'|'40GP'|'40HC'|..., seal, weightKg }]), pieces, package_type, gross_weight_kg, volume_cbm, chargeable_weight_kg, commodity, hs_codes text[] (from documents only — we do not classify), incoterm, is_hazardous, assigned_user_id, quote_id NULL, tms_ref NULL, closed_at NULL, created_at, updated_at`.

Stage state machine (in `packages/core/src/shipment.ts`):
`quoted → booked → documents_pending → in_transit → arrived → customs → delivered → closed` (+ `cancelled`). `quoted` = an enquiry/quote exists for a likely shipment (e.g. KCS-10377 in the demo). Transitions validated in code; every transition writes a timeline event.

**shipment_events** — timeline. `tenant_id, shipment_id, kind ('created'|'email_linked'|'document_received'|'document_checked'|'mismatch_flagged'|'chase_sent'|'stage_changed'|'quote_sent'|'invoice_received'|'note'|'approval_decided'|...), title, body NULL, actor_type ('user'|'crew'|'system'|'external'), actor_user_id NULL, actor_role_key NULL, message_id NULL, document_id NULL, approval_id NULL, occurred_at`

**document_requirements** — what each shipment needs. `tenant_id, shipment_id, doc_type, required_for_stage, due_at NULL, status ('missing'|'received'|'verified'|'waived'), document_id NULL, last_chased_at NULL, chase_count int, waived_by NULL, waived_reason NULL`. Generated from the country pack + mode/direction template when the shipment is created; editable.

### Documents and checks

**documents** — `tenant_id, file_id, shipment_id NULL, message_id NULL, doc_type ('bill_of_lading'|'sea_waybill'|'air_waybill'|'commercial_invoice'|'packing_list'|'certificate_of_origin'|'arrival_notice'|'delivery_order'|'supplier_invoice'|'customer_invoice'|'rate_sheet'|'tender'|'rate_reply'|'booking_confirmation'|'road_consignment_note'|'insurance_certificate'|'shipping_instructions'|'export_declaration'|'permit'|'other'), doc_type_confidence, is_draft bool, page_range int4range NULL (for multi-document PDFs), status ('received'|'extracting'|'extracted'|'needs_review'|'failed'|'verified'), extracted jsonb (shape per doc_type, see 06-ai-layer), extraction_schema_version, overall_confidence, verified_by NULL, verified_at NULL, ai_call_id NULL, created_at`

**checks** — results of deterministic checks. `tenant_id, kind ('doc_crosscheck'|'invoice_arithmetic'|'invoice_vat'|'invoice_trn'|'invoice_duplicate'|'invoice_vs_expected_cost'|'invoice_currency'|'margin_floor'|'unbilled_cost'|'quote_rules'), subject_type ('shipment'|'document'|'supplier_invoice'|'quote'), subject_id, field NULL (e.g. 'gross_weight_kg'), result ('pass'|'warn'|'fail'), severity ('info'|'warn'|'crit'), message (plain-English), details jsonb ({ values: [{ documentId, docType, value, source }], tolerance, expected, actual, differenceMinor }), status ('open'|'resolved'|'dismissed'), resolution NULL ('corrected_document'|'accepted_difference'|'requested_amendment'|'false_positive'), resolved_by, resolved_at, approval_id NULL, created_at`

### Approvals, outbound, memory

**approvals** — the queue at the heart of the product. `tenant_id, crew_role_key, kind ('send_quote'|'send_email'|'send_whatsapp'|'send_chase'|'send_followup'|'send_payment_reminder'|'send_rate_requests'|'post_supplier_invoice'|'resolve_mismatch'|'bill_unbilled_cost'|'submit_tender'|'link_message'), title, summary, priority ('urgent'|'high'|'normal'|'low'), status ('pending'|'approved'|'rejected'|'executing'|'executed'|'failed'|'expired'|'cancelled'|'copied'), payload jsonb (the draft: recipients, subject, body, attachments fileIds, posting data; zod schema per kind), original_payload jsonb (as drafted by AI, for diffing edits), evidence jsonb (sources, checks, calculation breakdown), subject_type, subject_id, shipment_id NULL, organization_id NULL, amount_minor NULL, currency NULL, required_role ('staff'|'manager'|'owner'), assigned_department, assigned_user_id NULL (set by Escalate), confidence, idempotency_key text (natural key per kind, e.g. `send_quote:{quoteId}`, `send_chase:{requirementId}:{date}`; unique partial index on `(tenant_id, idempotency_key) where status in ('pending','approved','executing')`), expires_at NULL, decided_by NULL, decided_at NULL, decision_note NULL, edited bool, executed_at NULL, execution_result jsonb NULL, execution_error NULL, attempts int, trace_id, created_at`

**outbound_messages** — what actually left (after execution), linked to `messages` (direction outbound). `tenant_id, approval_id, channel, adapter, external_id, status ('sent'|'failed'), error, sent_at`

**memory_items** — corrections become examples/rules. `tenant_id, crew_role_key, prompt_key, kind ('example'|'rule'), title, context jsonb (what the input looked like), before jsonb (AI output), after jsonb (human-corrected output), instruction text NULL (for rules, e.g. "Always quote Al Majid in USD"), scope jsonb ({ organizationId?, lane?, docType? }), source_approval_id NULL, created_by, active bool, use_count int, last_used_at`

### Sales

**rate_sheets** — `tenant_id, carrier_id NULL, name, mode, direction, currency, valid_from, valid_to, file_id NULL, mapping_template_id NULL, status ('importing'|'active'|'expired'|'failed'), row_count, import_errors jsonb, uploaded_by, created_at`

`rate_sheets.system_key` NULL (M14): a sheet Marsa keeps itself, unique per tenant (`rate_memory:sea_fcl`).

**rate_mapping_templates** — saved column mappings per carrier format. `tenant_id, name, carrier_id NULL, mapping jsonb (sheet name, header row, column → field), created_at`

**rates** — `tenant_id, rate_sheet_id, mode, origin_code, destination_code, via_code NULL, carrier_id NULL, service ('direct'|'transshipment'|...), transit_days NULL, unit ('per_kg'|'per_cbm'|'per_wm'|'per_20'|'per_40'|'per_40hc'|'per_shipment'), breaks jsonb ([{ minQty, priceMinor }]) , min_charge_minor NULL, currency, surcharges jsonb ([{ code, name, basis, amountMinor, currency }]), valid_from, valid_to, notes`

**local_charges** — Gulf local charges. `tenant_id, location_code (e.g. AEJEA, AEDXB), mode, direction, code (THC, DO, DOC, CUSTOMS_CLEARANCE, ...), name, basis ('per_shipment'|'per_container'|'per_kg'|'per_cbm'|'per_document'), amount_minor, currency, vat_category ('standard'|'zero'|'exempt'|'out_of_scope'), active`

**margin_rules** — `tenant_id, scope ('default'|'mode'|'customer'|'lane'), mode NULL, customer_id NULL, origin_code NULL, destination_code NULL, markup_type ('percent'|'fixed'), markup_value (percent as numeric or minor units), min_margin_minor NULL, floor_percent NULL, priority int`

**quotes** — `tenant_id, number (Q-1194), customer_id, contact_id NULL, request_message_id NULL, mode, direction, origin_code, origin_name, destination_code, destination_name, cargo jsonb ({ pieces, packageType, dimensions: [{ l, w, h, qty }], grossWeightKg, volumeCbm, commodity, isHazardous, unNumber?, temperatureControlled?, readyDate, incoterm }), extracted_evidence jsonb, chargeable_weight_kg, options jsonb ([{ label, carrierId, routing, transitDays, lines: [{ code, description, qty, unit, unitPriceMinor, totalMinor, costMinor, vatCategory }], sellTotalMinor, costTotalMinor, marginMinor, marginPercent, currency, validUntil, rateRefs: [rateId] }]), selected_option_index NULL, status ('extracting'|'pricing'|'needs_rates'|'draft'|'pending_approval'|'sent'|'won'|'lost'|'expired'|'cancelled'), valid_until, sent_at, first_reply_seconds NULL (request received → sent), outcome_reason NULL, outcome_at NULL, shipment_id NULL (if won), followup_count, last_followup_at, parent_quote_id NULL (revisions), source_channel ('email'|'whatsapp'|'manual'|'tender'), created_at, updated_at (optimistic locking)`

**imports** (M14) — one history import: a mailbox backfill or an uploaded export. `tenant_id, source ('outlook'|'gmail'|'upload'), status ('running'|'done'|'failed'), connection_id, mailbox_id NULL, file_id NULL (the export), filename NULL, days, cursor jsonb (per folder the provider's next page and the folders done; for an upload the next archive entry), started_at, finished_at NULL, messages_read, messages_stored, rates_observed, errors jsonb (the latest 50: item and message), started_by NULL, created_at, updated_at`.

**rate_observations** (M14) — one price seen in one past email: evidence, not a fact. `tenant_id, kind ('sold'|'bought'), mode, origin_code NULL, origin_text, destination_code NULL, destination_text, via_code NULL, unit (as rates.unit), price_minor, currency (as written, never converted), surcharges jsonb, min_charge_minor NULL, transit_days NULL, valid_from NULL, valid_to NULL, equipment NULL (20GP/40GP/40HC/45HC), organization_id NULL (the customer for sold, the partner or carrier for bought), carrier_id NULL, observed_at (the email's date), source_message_id, source_file_id NULL, source_kind ('sent_quote_email'|'sent_quote_attachment'|'partner_reply'|'carrier_offer'|'rate_sheet_attachment'), evidence jsonb ({ fields: { field: { quote, confidence } }, aiCallId, partyName }), confidence (the lowest of the fields pricing needs), status ('observed'|'confirmed'|'dismissed'), confirmed_by NULL, confirmed_at NULL, confirmed_rate_id NULL, dedupe_key, created_at`. Unique `(tenant_id, dedupe_key)` (sha-256 of tenant, kind, mode, places, equipment or unit, price, currency, day and the email's Message-ID). A confirmed observation is a `rates` row on the system sheet `rate_sheets.system_key = 'rate_memory:<mode>'` ("Rate memory (confirmed)").

**rate_requests** — Procurement Officer. `tenant_id, quote_id NULL, lane jsonb, cargo jsonb, status ('drafted'|'sent'|'partially_answered'|'answered'|'closed'), deadline_at, created_at`
**rate_request_recipients** — `tenant_id, rate_request_id, partner_id, message_id NULL (outbound), status ('pending'|'replied'|'declined'|'no_reply'), chased_at`
**rate_responses** — `tenant_id, rate_request_id, partner_id, message_id, price_lines jsonb, total_minor, currency, valid_until, transit_days, conditions text, confidence, is_best bool`

**tenders** — `tenant_id, customer_id, name, file_id, output_file_id NULL, status ('uploaded'|'parsing'|'mapping_review'|'pricing'|'review'|'completed'|'failed'), sheet_mapping jsonb, lane_count, priced_count, gap_count, deadline_at NULL, created_at`
**tender_lanes** — `tender_id, tenant_id, row_index, origin_text, destination_text, origin_code NULL, destination_code NULL, mode, equipment NULL, volume NULL, volume_unit NULL, sell_price_minor NULL, cost_price_minor NULL, currency, source ('rate_sheet'|'rate_request'|'manual'|'gap'), rate_id NULL, gap_reason NULL, notes`

### Finance

**supplier_invoices** — `tenant_id, document_id, supplier_id NULL, invoice_number, invoice_date, due_date NULL, currency, subtotal_minor, vat_minor, total_minor, lines jsonb ([{ description, qty, unitPriceMinor, amountMinor, vatRate, vatMinor, chargeCode?, shipmentRef? }]), supplier_trn NULL, shipment_id NULL, status ('received'|'checking'|'flagged'|'ready_to_post'|'pending_approval'|'posted'|'rejected'|'duplicate'), posting_ref NULL, posted_at NULL, created_at`

**customer_invoices** (AR, synced from accounting/TMS or seeded) — `tenant_id, number, customer_id, shipment_id NULL, issue_date, due_date, currency, total_minor, balance_minor, lines jsonb, status ('open'|'partially_paid'|'paid'|'overdue'|'disputed'|'written_off'), last_reminder_at NULL, reminder_count, external_ref`

**shipment_financials** (view or table refreshed by Cost Controller) — `tenant_id, shipment_id, cost_total_minor, billed_total_minor, margin_minor, margin_percent, unbilled_items jsonb, computed_at`

### Knowledge

**knowledge_sources** — `tenant_id, title, kind ('sop'|'customer_rule'|'faq'|'email_thread'|'other'), file_id NULL, text_content NULL, organization_id NULL, status ('processing'|'ready'|'failed'), chunk_count, updated_at`
**knowledge_chunks** — `tenant_id, source_id, ordinal, content, embedding vector(<EMBED_DIM>), metadata jsonb`. HNSW index on embedding, filter by tenant_id; requires pgvector ≥ 0.8 with `hnsw.iterative_scan` enabled, or over-fetch then filter (D32).
**knowledge_questions** — log of questions and answers for quality review. `tenant_id, user_id, question, answer, cited_chunk_ids uuid[], ai_call_id, helpful bool NULL`

### Reporting

**briefs** — `tenant_id, for_date, recipient_user_id, content jsonb (sections), text_rendered, status ('composed'|'sent'|'failed'), outbound_message_id NULL, ai_call_id`
**reports** — `tenant_id, period_kind ('week'|'month'), period_start, period_end, metrics jsonb, narrative text, created_at`
**metric_snapshots** (daily rollups for fast dashboards) — `tenant_id, date, metrics jsonb ({ tasksHandled, quoteRequests, medianFirstReplySeconds, quotesWon, documentsChecked, invoicesChecked, mismatchesFound, amountFlaggedMinor, approvalsApprovedNoEdit, approvalsEdited, ... })`. Unique `(tenant_id, date)`.

### Observability and audit

**audit_log** — append-only. `tenant_id NULL, actor_type ('user'|'crew'|'system'|'operator'), actor_user_id NULL, actor_role_key NULL, action (dot.case, e.g. 'approval.approved', 'quote.drafted', 'invoice.posted', 'settings.updated', 'operator.impersonation_started'), subject_type, subject_id, summary (plain English, shown in Crew activity), details jsonb, ai_call_id NULL, trace_id, ip NULL, created_at`

**ai_calls** — `tenant_id NULL, crew_role_key NULL, prompt_key, prompt_version, provider, model, tier, input jsonb (rendered prompt parts + file refs), output_raw text, output_parsed jsonb NULL, schema_valid bool, repair_attempted bool, error_kind NULL ('timeout'|'rate_limited'|'safety_block'|'schema_invalid'|'provider_error'), error_message NULL, tokens_in, tokens_out, cost_usd numeric(10,6), latency_ms, trace_id, job_id NULL, subject_type NULL, subject_id NULL, attempt int (1 = first try), replay_of_id uuid NULL (set when re-run from the Operator Console), pinned bool default false (excluded from retention purge, e.g. golden-set inputs), created_at`. Index `(tenant_id, created_at)`, `(trace_id)`, `(prompt_key, created_at)`.

**job_events** — our own log of job lifecycle beyond pg-boss tables. `tenant_id NULL, job_name, job_id, status ('started'|'succeeded'|'failed'|'retrying'), attempt, duration_ms, error NULL, trace_id, created_at`

**request_log** — lightweight request log written by middleware for mutating requests and errors only. `tenant_id NULL, trace_id, method, path, user_id NULL, status, duration_ms, created_at`

**error_events** — grouped by fingerprint in the Operator Console. `fingerprint, tenant_id NULL, trace_id, service ('web'|'worker'), kind, message, stack, context jsonb, created_at`

**worker_heartbeats** — `instance_id, started_at, last_beat_at, version`

**eval_cases** — golden cases added from the Operator Console (in addition to repo fixtures). `id, tenant_id NULL (null = platform case), suite, prompt_key, input_ref jsonb, expected jsonb, tags text[], created_from_ai_call_id NULL, created_at` (inputs pinned, excluded from retention purge)

**eval_runs** / **eval_results** — AI evaluation runs (see 10-testing). `eval_runs: id, tenant_id NULL (null = platform golden set), suite, provider, model_map jsonb, prompt_versions jsonb, started_at, finished_at, summary jsonb`; `eval_results: run_id, case_id, passed bool, score numeric, field_results jsonb, ai_call_id`


## Additions required by the feature spec

These come from `02-features.md` §5 (kept identical) and are part of the target model. Some are already folded into the tables above. Create them in the milestone that first needs them.

| Addition | Why |
|---|---|
| `documents.doc_type` values `booking_confirmation`, `road_consignment_note`, `insurance_certificate`, `shipping_instructions`, `export_declaration`, `permit` (drafts use the existing `is_draft` flag) | Requirement templates (`03-freight-domain.md` §8, DECISIONS D26) and the KCS-10318 checklist |
| `locations` reference table (not tenant-owned): `code` (UN/LOCODE), `name`, `country`, `kind` (port/airport/inland/border), `aliases text[]`, `group_code` (e.g. DXB+DWC = "Dubai air") | Location normalisation for linking, pricing, tenders |
| `notifications` (`tenant_id, user_id, kind, title, body, link, read_at, created_at`) | In-app bell (§2.13) |
| `charge_codes` mapping cache (`tenant_id, source_kind, organization_id, normalized_description, charge_code, vat_category, confidence`) | AP VAT categories and Cost Controller normalisation |
| `accounting_mappings` (`tenant_id, charge_code, account_code, tax_code`) | Posting supplier bills (§3.4) |
| `organizations.flags jsonb` (`requiresCertificateOfOrigin`, `requiresLegalisedDocs`, `alwaysManualQuotes`, `noAutoReminders`, `optedOutWhatsApp`) and `organizations.tags` used for partner coverage | Several crew members |
| `users.salutation` (e.g. "Mr. Khalid") | Brief greeting |
| `quotes.parent_quote_id` (revisions) and `quotes.source_channel` (`email`/`whatsapp`/`manual`/`tender`) | Revisions and metrics |
| No new approval kinds: "Ask customer" is a `send_email`; procurement uses the "Wait / Use best now" banner (no `choose_rate`) | Procurement flow |
| `approvals.status` value `cancelled` (DECISIONS D10) and `approvals.assigned_user_id` (Escalate, §2.15) | Approvals |
| `users.session_version int` (DECISIONS D23) | Auth |
| `organizations.roles text[]` column (listed in prose in 05), `quotes.updated_at` (optimistic lock), `rate_request_recipients.tenant_id` | Data integrity and tenancy |
| `messages.conversation_state` for WhatsApp (`open`, `needs_review`, `handed_over`, `closed`) and `contacts.opted_out_at` | Concierge and outbound limits |
| `tenants.settings.baseline`, `tenants.settings.fx` (covered by RulesSchema, no new table) | Reports and FX |
| `pg_trgm` extension + normalised reference columns/indexes on shipments, organizations, quotes, supplier_invoices, messages | Global search |

## Seed data

`packages/db/seed` creates: one operator user (Nawfel), the demo tenant **Kanzara Cargo Services** (prefix `KCS`, package `growth` as in the Crew mockup: 9 crew members hired in `normal` mode with demo adapters, the 4 Full-package roles shown as "Not hired"; a demo control "Show Full package" enables all 13 — see `09-demo.md`) and its users (Faisal Rahman — operations manager, Mr. Khalid — owner, Reema — accounts, plus 3 staff), and the full demo dataset described in `09-demo.md`. Seeds are deterministic (fixed random seed, fixed "today" anchor that can be shifted so dates always look recent).
