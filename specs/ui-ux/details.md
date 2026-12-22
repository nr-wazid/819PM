# Small details with a large effect

Run the relevant rows while building and during final review. Each is a concrete check. If a row reveals a defect, fix it and verify the changed path and its neighbors before closing the work. Capture actual interaction evidence alongside screenshots. Use [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) as the proposed accessibility target. Automated scans alone cannot establish conformance.

| Check | Try this | Expected behavior |
| --- | --- | --- |
| First impression | Open a fresh installation with no records | Purpose, next step and prerequisite are obvious. No fake values, fake history, empty carousel or sales pitch. |
| Meaning | Cover the icon and read the action aloud | Label, subject, consequence and unit are clear. Confirmations name the affected record and count. |
| Discoverability | Start at the normal entry point with no direct link | Finish the job without a console, hidden setting, undocumented gesture or helper prompt. |
| Search | Type quickly, clear, then use Back | The latest response wins. No stale results flash. Query, selected tab, sort, scroll and focus return appropriately. Keep sensitive queries out of URLs and telemetry. |
| Loading | Delay a response and switch screens | Reserve space for content, avoid a flash of “no results”, cancel stale rendering and announce progress. Do not steal focus. |
| Repetition | Double-tap, press Enter twice, navigate away and return | One accepted effect. Show progress, a reachable result and a safe retry if uncertain. Success remains visible beyond a transient toast. |
| Forms | Submit multiple errors, correct one and toggle a dependent field | Focus the first error, link error text to the field, preserve safe inputs and never submit stale hidden answers. Mark optional fields and explain formats before failure. |
| Unsaved work | Reload, lose connectivity or edit in a second tab | Distinguish unsaved from saved and synced. Recover authorized non-sensitive drafts, offer a diff on conflict and warn before irreversible loss. Never persist secrets in browser drafts. |
| Session expiry | Let a session expire in the middle of a private task | Sign in again with a safe local return. Recheck rights and target version. Clear old private content. Do not silently repeat the command. |
| Empty and zero | Test zero, absent, still loading, unauthorized, suppressed and undefined | Each has correct wording. Zero is a measured value. Missing denominators never become 0 percent. Negative amounts and refunds retain their meaning. |
| Touch | Use a 320-pixel viewport with the on-screen keyboard and long labels | The action remains reachable, focused content visible and controls separated. Aim for 44 CSS pixels for common touch actions. No accidental sideways page scroll. |
| Keyboard | Navigate forward and backward without a mouse | Visible, unobscured focus. Operable menus and calendars. Escape dismisses the top overlay and returns focus. Dragging has buttons or keyboard equivalents. |
| Reading | Test 200 percent zoom, increased text size, high contrast, reduced motion and a screen reader | Names, descriptions, reading order, change announcements and structure make sense. No color-only error, clipped label or required animation. |
| Unexpected data | Use single-character and very long names, combining marks, apostrophes, different scripts, leading zeroes and a right-to-left locale | No corrupted identity, truncation that hides a decision, broken layout, guessed surname or numeric conversion of phone numbers. Dates and amounts stay unambiguous. |
| Time | Cross local midnight, a repeated hour and a missing hour | Show the zone and offset where needed. Countdown expiration follows server time. A stale browser clock cannot win a hold. |
| Media | Drop a broken file alongside valid files on a slow connection | Name the failed item, size limit, allowed formats and next action. Retry just that item. Do not expose a quarantined thumbnail or lose crops. |
| Tables | Select across pages, change filters, then lose access to one row | Selection scope is explicit. Revalidate before applying. Explain skipped rows. Keep the list useful on narrow screens. |
| Destructive action | Cancel a dismissal, then deliberately carry it out | Safe initial focus, accurate impact, no side effects on cancel, undo when possible, audit and a clear successor state. No misleading undo on an irreversible action. |
| Delivery | Read the actual email, printout, generated PDF, QR link or CSV as the recipient | Names, time zone, currency, language, page breaks, links, file name, plain text and permissions are correct. No internal IDs in user copy or unintended private fields. |
| Handoff | Finish in one role and log in as the next person | The next task is discoverable with correct state and only permitted context. Avoid duplicate reminders, old badges and stale counts. |
| Repair | Interrupt a provider and inspect the error as a customer, staff member and operator | A useful safe message, known state, retry or alternate path and trace reference. Logs explain what happened without exposing private content. |
| Performance | Use a representative large list, slow network and a cold page | Measure delay, layout change and interactions. Defer heavy editors until needed. No unnecessary full-page refresh or repeated request per visible row. |

For each changed component provide the relevant Storybook states, browser checks at narrow, tablet and desktop widths, light and dark operational themes, and at least one difficult content fixture. Inspect the rendered result. Store before and after captures for intentional visual changes. A snapshot update requires a reason and a separate review.
