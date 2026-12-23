# Engagement operations (M09.A/M09.B)

Migration `0064_engagement` (schema level 65) adds `engagement_placement`, `engagement_creative`, `engagement_exposure` and `engagement_display` in SQLite and PostgreSQL. Required ability: `engagement.manage` (owner bootstrap and delegable). Admin UI: `/admin/engagement`; public runtime page: `/engagement`.

## Staff flow

1. Create a placement (`POST /api/v1/engagement/placements`) with `name`, `kind` (`banner|inline|modal|fullscreen|slide_in|sidebar|floating|sticky_mobile`), `slot`, `priority`, `groupKey`; it starts `draft`. Activate it with `POST /api/v1/engagement/placements/:id/state {action:"activate"}` (also `pause` and `archive`).
2. Create a creative on the placement (`POST /api/v1/engagement/placements/:id/creatives`) with `name`, `content {title,body,ctaLabel?}`, `trigger`, `audience`, `caps`, `action`, and optional released `designRevisionId`. The creative starts `draft` and is editable with `PUT /api/v1/engagement/creatives/:id` while draft or paused.
3. Schedule it with `POST /api/v1/engagement/placements/:id/schedule {creativeId, window:{start,end}, zone}` using local `YYYY-MM-DDTHH:MM` values. The shared core parser validates the IANA zone, rejects nonexistent local times (spring-forward gaps), treats fall-back overlap using the earlier instant, and requires end after start. The placement must be active; scheduling stores derived UTC `startAt`/`endAt` and moves the creative to `scheduled`.
4. Activate (`POST /api/v1/engagement/creatives/:id/state {action:"activate"}`), pause, expire or archive it. Activation requires an active placement, a schedule, and a window whose local end instant has not passed. Delivery also checks the stored state and local window on every decision, so end time stops display even before an explicit expire.
5. Preview any creative with `POST /api/v1/engagement/creatives/:id/preview {context}`. Preview returns the rendered content, resolved action URL and blocking reasons, and records no exposure, display receipt, audit or outbox event.

## Delivery and accounting

`GET /api/v1/public/engagement/candidates?pageKey=&path=&device=&referrer=&utm_*...` evaluates placements/creatives inside one transaction with `Cache-Control: no-store`:

- Placement and creative must be active, the schedule window must contain the current instant, and audience filters must match (page key or path, device, referrer, UTM allow-lists, optional analytics consent).
- Enabled candidates are ranked by placement priority descending then creative ID. One placement wins once, one slot is used once, and only one overlay (`modal`/`fullscreen`) can win. Non-winners are returned in `skipped` with a reason (`state_paused`, `window_ended`, `consent_required`, `utm_mismatch`, `frequency_cap`, `dismissed`, `modal_already_selected`, `action_unavailable`, etc.).
- Frequency caps (`maxShown`, `window`: session/day/week in the schedule zone, `scope`: session or visitor) plus cooldown and dismissal durations are evaluated against durable `engagement_exposure` rows. Persistent visitor-scoped caps require analytics consent; without it, persistent-identity rules are skipped and session scope is used (response `persistentRulesSkipped: true`).
- Actions resolve to form (`/forms/{key}` only with a live published version), booking (`/book` with optional location/service checked), active short link (`/r/{slug}`), phone (`tel:`), or dismiss. Offer actions are validated on create (`404 OFFER_NOT_FOUND` if missing) and resolve at delivery only when the offer exists and is active (`/offers?offer=CODE`); missing, archived, scheduled or expired offers skip the creative with `action_unavailable`. Missing forms/links/locations similarly skip with `action_unavailable`.

`POST /api/v1/public/engagement/creatives/:id/display` requires `visible:true` in the request and locks the creative row. A hidden-tab request returns `{counted:false, reason:"hidden_tab"}` with zero writes. For a visible display, eligibility and caps are rechecked under the lock (so pausing after a pending trigger yields `409 ENGAGEMENT_NOT_ELIGIBLE` and no exposure), the exposure row is created/incremented atomically, a display receipt keyed by `Idempotency-Key` is stored (replays return the original exposure without incrementing), an audit entry `engagement.creative_displayed` is appended and a `placement.shown` outbox event (v1, payload `{creativeId, exposureId}`) is emitted in the same transaction. The `/engagement` page also rechecks candidates before showing a fired trigger and uses `IntersectionObserver` plus `document.visibilityState` so delayed/scroll/click/exit triggers cannot count while hidden or after pause.

Supported triggers: `immediate`, `load`, `delay {delayMs}`, `scroll {percent}`, `inactivity {idleMs}`, `click {selector}`, `exit`. Caps fields: `maxShown` (1–1000), `window` (`session|day|week`), `scope` (`session|visitor`), `cooldownMinutes`, `dismissMinutes` (dismissal survives navigation for the same session/visitor scope).

`POST /api/v1/public/engagement/creatives/:id/dismiss` stores `dismissed_at` on the current exposure and audits `engagement.creative_dismissed`; repeated dismiss is idempotent. `GET /api/v1/engagement/creatives/:id` returns aggregate exposure summaries and totals without raw visitor scope IDs.

## Open

M09.C widgets/reviews/countdowns/experiment variants require M29.A/M12.A and further M22 increments. Browser/Playwright interaction evidence, independent verification and protected CI remain open.
