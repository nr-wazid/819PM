# Fifteen shared engines

Each engine is a reusable contract and a reference implementation introduced with its first real consumer. Avoid a separate process per engine. The installation kernel supplies runtime configuration, a business-scoped unit of work, clock, ID generation, registry, audit and health. Module-specific decisions stay with the [record owners](../../FEATURES.md). Dependencies below are behavioral contracts.

## E01 Component

**Input** is a registered type and version, slot, props, design tokens, locale and allowed binding projection. **Output** is a validated node or a path-specific issue, then deterministic accessible rendering. Registry entries include allowed parents, child cardinality, editable properties, required capability, preview, runtime renderer, migration and source rights. Permit a draft to retain an unsupported node for repair. Block publishing it. Exercise identical rendering in the editor preview and standalone renderer. See [publishing](publishing.md).

## E02 Schema

Compile immutable field IDs, names, types, defaults, required flags, reference targets, uniqueness scope, read and write policies and localization rules into a validator and typed query plan. Support text, sanitized rich text, number, boolean, option, multiselect, tags, calendar/time/duration, contact and URL fields, address, asset/gallery, relations, money, measurement, percentage, repeater, nested object, slug, color, icon, location and computed values. Bound nesting and expression cost. Test type conversion, field deletion, missing translations and field permissions in lists, filters and derived outputs.

## E03 Form

Bind stable field IDs to sections, steps, conditions, input schema, consent prompts and allowed actions. Evaluate the visibility graph on the server in dependency order. Validate the visible answers, remove hidden values and reject unknown fields. Persist a permitted submission once against its version. Side effects reference that submission. Use the same decision vectors across browser, embeds and API. Prove that navigating backwards and switching branches removes obsolete answers.

## E04 Rules

Evaluate a versioned declarative expression tree against typed allowed facts and a supplied clock. Support explicit boolean groups, equality, comparisons, range, set membership and presence. Reject unknown operators, cycles, implicit coercion and unbounded complexity. No code strings, network calls or database access. Return outcome, matched rule IDs and safe explanations. Missing facts cannot grant eligibility. Compare boundary cases and repeated evaluations on the same input.

## E05 Scheduling

Accept a zone, local calendar rule, exclusions, active interval, lead time and missed-run policy. Produce ordered absolute occurrences with stable IDs. Treat booking intervals as half-open. Resolve ambiguous local times explicitly. A recurring campaign may skip missed occurrences while a scheduled release must revalidate before catching up. Persist the next due occurrence and advance it once. Test restarts, clock changes, leap days and deleted future reservations. See [transaction rules](../database/transactions.md).

## E06 Workflow

Validate and freeze a bounded graph of triggers, typed conditions, waits, approvals, commands and terminal outcomes. Persist each run, current node, attempt, causation path and approved input digest. A wait releases the worker. Wake by persisted due time or correlated event. Reauthorize and deduplicate each action. Mark unknown effects for reconciliation. Detect repeated trigger chains and cap total work. Prove a restart at every side-effect boundary.

## E07 Audience

Compile permitted fields and matching rules to a scoped query. A preview explains includes and exclusions. Execution materializes a versioned destination snapshot, deduplicates normalized endpoints and respects contact merges. Intersect with current consent, channel suppression, locality and plan state immediately before dispatch. Live site targeting uses only permitted visitor facts. Compare preview, actual exclusions and delivery counts after a withdrawal.

## E08 Event

Domain facts carry immutable ID, type version, owner, sequence, time, actor reference and correlation. Save alongside source data. Dispatch through the durable [event contract](../api/events.md). A local in-memory signal may refresh a current view. It cannot be the sole record of a required action. Replay a delivery after a crash and prove the consumer effect and its trace remain singular.

## E09 Template

Own versioning, portable references, declared placeholders and dependency validation. Resolve each placeholder against an allowlist for its channel, escape for the output context and reject missing required values. Copy into the destination as a draft, remapping IDs and preserving provenance. Templates cannot copy recipients, grants, access codes or live schedules. Render preview and actual output with the same data and compare after an import.

## E10 Search

Accept principal, audience, locale, typed filters, query and cursor. Return permitted, stable IDs, safe snippets and a continuation. Each adapter handles normalization and ranking, with deterministic ID tie-break. Publish and delete by generation. Keep staff and public indexes distinct. Authorize again before returning results. Rebuild into a shadow generation, replay changes and swap after reconciliation. Verify visibility, paging and deletion across all adapters even when ranking differs.

## E11 Payment

Represent a price as integer minor units and a currency. Accept a frozen payable reference, intent, amount and key. Return an internal payment ID, provider reference if known, disposition and next action. Keep settlement, invoicing, coupon quotas, gifts, loyalty and memberships as separate owner ledgers. Match remote confirmation to the original intent. A duplicated notification or retry never creates a second movement. Exercise late success, out-of-order reversal and partial failure.

## E12 Integration

Each provider declares capabilities, configuration schema, credential references, supported environments, connection test, timeout, rate handling, retry semantics, remote idempotency and reconciliation mechanism. Normalize failures to configuration, authorization, rejected, throttled, temporary or unknown result. Bind incoming callbacks to an installation and verified provider. No generic fallback reporting success. Run an adapter test with real provider evidence or retain an explicit qualification gap.

## E13 Permission

Evaluate installation, principal, feature state, ability, scope, resource attributes, purpose and current policy revision. Return allow or deny, a row predicate, field mask and a safe diagnostic reason. Apply to single reads, lists, search, export, commands, jobs, subscriptions and approvals. Resolve hard privacy exclusions before role grants. Recheck at execution. Validate that a revoked actor loses pending work and the ability to reopen previously issued links. See [security](../security/README.md).

## E14 Localization

Resolve interface language, subject translations, alternate URLs, direction and a fallback chain. Keep financial currency independent of display locale. Separate local dates from absolute instants. Render ambiguous visit times with offset and named zone. Flag stale translations and missing required legal text. Compare a public page, its action, receipt and reminder across locales for the same underlying subject and amount.

## E15 Storage

Reserve capacity, assign a business-local object key, accept bytes into quarantine, inspect, finalize immutably and record metadata. Authorize before issuing any download or scoped upload grant. Public variants, restricted documents, temporary work and backups use distinct access policies. Reference counting includes drafts, live and restorable releases and retained backups. Delay cleanup until a second reference check. Exercise quota races, interrupted multipart upload, orphan cleanup and cross-provider copy with digest comparison.
