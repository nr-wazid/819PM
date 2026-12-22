# Security, privacy and operating trust

These are defensive implementation requirements. The product must be evaluated for its actual markets, providers, customer agreements and types of data before handling sensitive material. No regulatory compliance or legal effect is established by this plan. Use fabricated, non-identifying data for development and testing.

## What the system must protect

| Situation | Boundary and control | Evidence for acceptance |
| --- | --- | --- |
| A public request, callback or queued job reaches a shared process | Resolve only verified host or bound installation identity. Reject an unknown or inconsistent binding. Keep separate database handles, secrets, object keys, search namespaces, queue partitions, cached responses, metrics and live channels. | Issue ordinary concurrent operations for businesses with the same record IDs. No response, export, event or trace crosses the boundary. |
| Someone obtains a stale link or loses a role | Better Auth owns sessions and recovery. M51 evaluates the live policy for the requested action, field and subject. Revocation invalidates future reads and dispatches. Expiring grants are purpose and resource specific. | Revoke while logged in. Verify list, detail, download, saved report and pending operation. |
| A public form, webhook or script crosses into a trusted surface | Validate shape, limits, origin and content type. Apply rate limits, anti-abuse controls and provider authenticity checks. Use appropriate CSRF protection for cookie-authenticated writes, restrictive CSP, output encoding and isolated embeds. | Verify permitted functionality with protection active. Rejected requests yield safe errors and no business change. |
| A confidential file is shared or replaced | Private storage, opaque object IDs, quarantined inspection, scoped transfer and revocable reads. Separate public media transformations from confidential documents. | Check denied preview, expired grant, updated version, failed inspection, withdrawal and deletion. |
| An operator, extension or model requests a privileged effect | Explicit scoped identities, step-up on high-impact changes, bounded intent, human approval tied to version and parameters, audit. No automatic authority from admin appearance or tool availability. | A cancelled, altered, expired or revoked proposal cannot execute. Show one durable result for a permitted replay. |
| Backups, telemetry or support exports leave the normal request path | Encrypt sensitive copies, segregate recovery keys, minimize logs and govern access and retention. Restrict export links and audit reads. | Restore in isolation. Verify suppression, erasure history, role revision and absence of sensitive markers in reports and traces. |

## Starting permission matrix

Roles are presets over explicit abilities, never hardcoded role-name checks. Combine the installation, enabled module, actor, row scope, purpose and field mask. Apply the most restrictive applicable privacy rule. Default deny on missing context. See [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

| Principal | Initial allowed scope | Separate grant or prohibition |
| --- | --- | --- |
| Visitor | Published public data, a scoped submission, own unexpired hold and preferences | No contact lookup, confirmation for someone else's hold or draft discovery |
| Customer | Verified self-linked appointments, shared documents, receipts and progress | No internal notes, staff-only data or other household members by inference |
| Reception or practitioner | Assigned branch, minimum contact and operational appointment details | File review, bulk export, discounts and finance require separate abilities |
| Designer or translator | Authorized content, brand, media and preview | Publication, scripts, customer data and module install are separate |
| Marketing staff | Approved audience counts, campaign drafts and permitted aggregate reports | Raw sensitive fields excluded. Launch and export separate. No ability to override suppression. |
| Adviser or file reviewer | Assigned contact checklist and authorized file versions | No unrelated client files or general downloads by folder |
| Finance | Assigned quotes, payment status, invoicing and reconciliation | Refund, adjustment, credential configuration and customer documents separate |
| Owner or delegated admin | Manage business, grants and setup within the installation | Protect last owner. Explicit review for new trust grants, credentials, exports, restore and irreversible actions. Sensitive file access still needs purpose. |
| Service client, worker or AI | Declared operations over an explicit scope | Delegation cannot exceed authorizing principal. Scheduled system work uses a dedicated limited identity. |
| Hosting operator | Availability, versions, resource use and recovery operations | No routine access to customer content. Time-bound support access requires explicit scope, audit and revocation. |

## Lifecycle rules

- Use supported identity and secret-management libraries. Secure transport, appropriate cookie protections, session rotation, recovery and MFA apply to privileged access. Require fresh verification for grant changes, billing destinations, sensitive exports and restore. Protect the initial claim with a local setup authority. Keep account recovery available without central management.
- Inspect uploads before use. Enforce authorized file type, detected content, limits on size and processing, storage outside executable paths, random object identity and appropriate scanning. Unavailable inspection keeps a file pending. Deliver restricted files through a fresh access check. See [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).
- Separate contact service use from marketing, analytics, replay, AI processing and public testimonials. Record policy version and decision per subject, purpose and channel. Default optional collection off. Never send customer documents, private intake text or credentials into external analytics or general AI prompts.
- For each field record purpose, source, controller, recipients, retention trigger, duration, erasure and export handling. Determine the actual retention schedule before enabling the affected production use. On verified erasure, each owner returns removed, anonymized or retained with a documented hold. Reconcile object versions, caches, indexes, processors and restore records.
- Keep restricted recovery records for withdrawals and erased subjects separately from old backups. Apply them before any restored site can serve traffic or resume delivery. A missing reconciliation ledger blocks reopening the affected data path.
- Use structured audit fields for effective actor, scoped action, affected ID, decision, safe change summary, reason, time and correlation. Never log raw sessions, action links, payment details, message text, answer bodies, unrestricted request payloads or secrets. Operators must be able to diagnose without reading customer content.

For a suspected data exposure, restrict the affected path, stop outgoing effects, preserve scoped evidence, alert the authorized operator, assess affected records and obligations, apply the fix and repeat isolation and recovery tests. Never solve a production incident by weakening consent or access checks.
