# The experience contract

A business owner should be able to finish today's work without understanding a module graph, database, transport or event. Use plain verbs from the job. “Move appointment” should lead to choosing a new time and a confirmed result. Reserve infrastructure vocabulary for diagnostics.

## Five surfaces

| Surface | Default context | Required behavior |
| --- | --- | --- |
| Public website `/` | The requested business, route, locale and live release | Readable content before interactivity. Independent brand and type scale. One obvious next action. Live facts come from the owning service. |
| Staff `/admin` | Current location and permitted workload | Today, urgent exceptions and handoffs first. Remember a user's working context. No empty chart wall or invented notifications. |
| Designer `/studio` | A specific revision and language | Own the reversible draft. Small controls by default, full inspector on request, real preview and explicit release. |
| Customer `/portal` | Verified individual | Next appointment, requested action, documents, order and receipts where enabled. Private navigation and help. No staff terminology or notes. |
| Developer `/api/v1` | Scoped client or delegated identity | Discoverable operations, documented outcomes, errors with recovery guidance and a trace ID. |

## Twelve navigation sections

The capability ID gives the owning page. Additional contextual links may open the same action. Hide entire sections that do not apply. Keep location, account, search, help and alerts in a consistent frame. Business or advanced mode does not change permissions.

| Section | Destinations and owners |
| --- | --- |
| Overview | Today's work and activity, tasks M39, notifications M56, setup M47, contextual help M61 and assistant M48 |
| Website | Pages and releases M01, Studio M02, collections and blog M03, assets M04, navigation M05, SEO M06, search M07, translations M08, templates M45 and site controls M62 |
| Engagement | Promotions on the site M09, forms M10, quizzes and surveys M11, experiments M12 |
| Customers | Contacts, leads, segments and pipeline M16, portal M19, reviews M29 and documents M38 |
| Services | Catalog and menu M14, staff and resources M15, packages and memberships M32, branch shortcut M13 |
| Appointments | Availability, booking and calendar M17, check-in, queue and waitlist M18 |
| Marketing | Campaign calendar M20, funnels M21, offers M22, email M23, SMS and WhatsApp M24, social M25, loyalty M30, referrals M31 and links M43 |
| Communications | Inbox M26, live chat M27, chatbot M28, templates and delivery history via their owners |
| Sales & payments | Gift cards M33, quotes M34, orders M35, payments and refunds M36, invoices M37 |
| Automation | Workflows, schedules and execution history M40 |
| Analytics | Outcomes and exports M41, optional consented behavior M42 |
| Settings | Business M13, brand M44, presets M46, connections M49, accounts M50, roles M51, privacy M52, security M53, modules M54, jobs M55, health M57, recovery M58, updates M59 and developer tools M60 |

## Interaction patterns

- **Working lists** remember permitted filters and sort, offer a clear filter action and distinguish a truly empty state from no matches. Return from detail to the same row. Lists scale by cursor. Show selected count, current page versus all matches and a per-row outcome after bulk actions.
- **Time and scheduling** show a list alternative, branch time zone, visitor time when different, duration and the effective policy. Describe the change in words before commitment. Preserve the user's selections when a competing booking wins.
- **Draft and publish** clearly separate saved, privately previewed, scheduled, public, failed and superseded states. Show the live link, pending edits and effects on other pages. No ambiguous “Done” on a queued operation.
- **Admin visual language** uses a compact hierarchy, a consistent type scale, semantic light and dark tokens, one primary action per task, predictable spacing and restrained motion. Prefer an informative row or table to redundant cards. Use color together with text. Avoid ornamental dashboard animation.
- **Business website visual language** follows each business's tokens. A clinic can prioritize practitioner trust and clear times, a café its menu and opening hours, a consultancy its service steps. Verify these are meaningfully different in composition, wording and actions. Shared mechanics must stay consistent.
- **Lifecycle of any action** includes initial, loading, genuinely empty, partial, ready, submitting, success, uncertain, invalid, denied, conflict, offline, failed and recovered states as applicable. Test the path between them. Do not make every state a separate screen.

[Detail checks](details.md) and [the release rubric](../../QUALITY.md) apply to every changed surface.
