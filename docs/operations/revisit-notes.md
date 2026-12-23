# Revisit notes — scope and UI choices to improve

This file tracks places where implementation was deliberately narrower than the ideal interaction or architecture so they are not forgotten. It is not a claim that the work is complete.

## Open revisit items (2026-12-24)

- **M36.A payments UI (`/admin/payments`, `/pay/[token]`)**: the hosted page is currently authoritative-status-only for the local `test` provider; it has no real provider redirect/payment action inside the browser, no detailed receipt/settlement timeline beyond raw JSON areas, and no mobile/browser interaction evidence. Revisit with M36.B/C provider checkout links, expired-link states and Playwright/accessibility checks. The admin page has functional create/refund controls but needs richer movement/attempt filters and payment-link copy/recovery.
- **M36.A payment API**: only M49 `test` provider connections with HMAC signed inbound are supported; real provider qualification, outbound creation retries/lost-response reconciliation and external provider flows belong to M36.C and remain open.
- **M37.A billing UI (`/admin/invoices`, `/portal/invoices`)**: current pages cover draft lines, issue, movement application, credits, explicit unpaid void, balance breakdown and printable receipt JSON, but receipt download/localized rendering, receipt search, unified correction history, reminders and richer mobile/accessible interaction evidence remain for M37.B/C and browser verification.
- **M33.A gift cards UI/API (`/admin/gift-cards`, `/gift-cards`)**: the full code is shown once in the issuance response and never sent automatically or recoverable; delivery status, split tender, expiry/reversals, revocation/replacement, invoice tender linkage and browser/accessibility interaction evidence remain for M33.B/C and later work. Public balance lookup is proof-based (full code) without additional recipient authentication.
- **HTTP route extraction**: portal, tasks, backups, documents, quotes, orders, payments (and billing when added) are focused modules, but the legacy `apps/web/src/http/app.ts` still exceeds 40,000 lines. Biome has a temporary formatter/`noImplicitAnyLet` override scoped only to that file; keep extracting route families and remove the override.
- **Browser/independent verification**: Playwright/browser interactions, independent verifier access and protected CI remain unavailable across all implemented slices; all current evidence is local self-review.
- **Earlier functional-only UIs**: admin/portal pages for quotes, orders, documents, payments and invoices are functional and SSR-tested but have not had full Storybook state coverage, dark/light visual audit, 200% zoom/screen-reader checks or Playwright keyboard journeys. Revisit each changed surface when browser automation is available.

Update this file whenever a slice narrows UI/interaction scope or leaves a known quality gap; include the increment ID, what was narrowed, and the follow-up owner.
