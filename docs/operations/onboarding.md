# Onboarding and setup readiness (M47.A)

`setup.manage` is an owner bootstrap ability (owner role now has 21 explicit rules; delegable at `installation` scope). Migration `0028_onboarding` (schema level 29) adds `setup` (seeded singleton at step `identity`, completed `{}`, version 1) and `setup_check(key unique,target,observed,status,reason)`. The installation port gains `setDomainMappings` to store verified custom hostnames with `verifiedAt`.

## Derived setup steps

`GET /api/v1/setup/overview` (session + `setup.manage`) derives readiness from saved domain records instead of trusting a static badge:
- Required steps: `identity` (installation exists with owner policy grant), `preset` (Setup preset key/number chosen and present; M46 preset application records this on successful apply), `profile` (M13 business profile exists), `brand` (published M44 brand revision exists), `pages` (a Studio design has a head draft revision), `preview` (saved `preview` check passed after the latest design update), `release` (active M01 site release with at least one page).
- Optional steps: `services` (an optional module such as `website` active) and `connections` (an M49 connection exists or the step was explicitly skipped). Optional pending steps appear as warnings and never block completion. Required pending steps appear as blocking issues and `next` points at the first unmet requirement with `why`, `fix` and `href`.
- Response includes setup metadata (preset key/number, derived step, version, completed, completedAt), steps, blocking/warnings, verified domains, actual `siteAddress` (first verified domain `https://<host>` else `APP_URL`) and `live {active,releaseId,generation}`. `live.active` is true only when the current release is active with a manifest page; the UI shows a live badge only from this checked field.

## Checks, skips and completion

- `POST /api/v1/setup/checks` body `{target}` (session + `setup.manage`) returns `{blocking,warnings,next}` and upserts `setup_check` keyed by target:
  - `target:"preview"` builds a candidate manifest from all Studio design head revisions through the M01 `buildSiteCandidate` command (`allowUnreleased:true`, no live manifest), records `setup_check(key="preview")` as passed or blocked with the failure reason, and reports preview blockers (e.g. unresolved localized path) including the exact preview failure text.
  - `target:"publish"` or `"all"` rechecks all required blockers and optional warnings; a specific step key filters to that step. Non-preview checks also upsert `setup_check(key=target, status)`.
- `POST /api/v1/setup/skip` body `{step}` permanently records an optional step in `setup.completed.skipped` and returns the updated overview. Skips for required steps return `409 SETUP_STEP_REQUIRED`; invalid steps return `400 INVALID_REQUEST`.
- M01 active release creation/activation calls the setup evaluator inside the same transaction (from the owning module command). If required blockers are gone and live is active, setup completes exactly once: `setup.version` increments, `completed` records `completedAt` and the completing release ID, audit `setup.completed` and outbox `setup.completed` v1 payload `{releaseId}` on aggregate `setup:singleton` stream sequence = new version with the request trace are written. Additional publish clicks or a later active release find `completedAt` set and emit no duplicate completion. When setup blockers are absent (e.g. no preset), the evaluator is a no-op so unrelated site publication flows are unaffected. Rechecking publish after completion returns `blocking:[]`, `warnings:[]`, `next:null`.

## Domain control (M47-2)

- `POST /api/v1/setup/domains/challenge` body `{hostname}` validates a lowercase DNS hostname (no scheme/path/IP/localhost) and returns `{hostname, recordName:"_sbp-challenge.<hostname>", recordValue:"sbp-domain-verify=<digest>"}` derived with the server auth secret.
- `POST /api/v1/setup/domains/verify` body `{hostname, recordValue}` requires session + `setup.manage`. A missing/wrong proof returns `400 DOMAIN_UNVERIFIED` and does not modify `installation.domain_mappings` or site address. On a valid proof it stores `{hostname, verifiedAt}` via `installations.setDomainMappings`, audits `setup.domain.verified` (hostname/verifiedAt only) and returns `{domain, address:"https://<hostname>"}`.
- `GET /api/v1/setup/domains` returns verified `domains` and `siteAddress`; overview uses the same derived address. Local verification compares the TXT record value returned by the challenge endpoint directly because no external DNS resolver is available in this environment; production DNS lookup remains deployment work, and host-based request routing outside the site-address display is not implemented yet.

## UI and limits

- `/admin/setup` (linked from `/` and `/account`) shows the actual site address, live badge only after `live.active`, next required step and why/fix/href, all steps with optional skip buttons, publish/preview check buttons with results, and custom-domain challenge/verify controls. SSR 200/headings are verified locally; browser automation remains unavailable.
- M47.B (service/team/email/booking/domain guidance with incomplete room assignment pointers) and M47.C (reopen readiness after required provider expiry while pages stay available) remain open, as do browser automation, independent verifier/protected CI and remaining increments.
