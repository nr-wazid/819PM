# Additional acceptance checks by capability

Each row adds a user observation and an independent system check to the numbered cases in its [spec](../../FEATURES.md). Run each at the earliest increment that supports it. These are minimum examples. Apply the [full perspective review](perspectives.md) to affected paths, including unusual users and failure states.

## Website and content

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M01 Website engine](../modules/01-website.md) | Open an old bookmark after a slug change and follow it without a loop. | Warm the old page on two nodes, publish a layout change and inspect the pinned header, body and asset versions. |
| [M02 Studio](../modules/02-studio.md) | Reorder with a keyboard, undo twice and keep the intended item selected. | Round-trip an unfamiliar node version without silently deleting its content. |
| [M03 CMS](../modules/03-cms.md) | Rename a field without re-entering data on each page. | Compare binding IDs, filter results and export after migration and re-import. |
| [M04 Media](../modules/04-media.md) | Retry one failed upload in a batch without losing the other crops. | Restore a release that still references a replaced image and verify its bytes. |
| [M05 Navigation](../modules/05-navigation.md) | Use Escape inside a nested mobile menu and land on its opener. | Change language while deep in navigation and verify every target is public. |
| [M06 SEO](../modules/06-seo.md) | See which live page caused a broken-link warning and jump to the offending link. | Compare rendered canonical, alternates, sitemap and robots rules after unpublishing. |
| [M07 Search](../modules/07-search.md) | Return from a result and recover query, filters, position and keyboard focus. | Withdraw access while a page of results is open and verify totals also shrink. |
| [M08 Localization](../modules/08-localization.md) | Switch language on a detail page without losing the subject or changing its price. | Render right-to-left content across a local midnight with an untranslated optional field. |

## Website engagement

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M09 Engagement](../modules/09-engagement.md) | Dismiss an offer on a phone without covering the main booking action. | Change campaign status while a timer is pending and verify no hidden impression. |
| [M10 Forms](../modules/10-forms.md) | Correct the first invalid answer without losing later valid answers. | Clear a conditional branch and inspect stored answers, export and automation payload. |
| [M11 Interactive content](../modules/11-interactive.md) | See assumptions and rounding before relying on a calculator result. | Evaluate both edges of a range and compare displayed and persisted answers. |
| [M12 Experimentation](../modules/12-experiments.md) | Preview a variant without entering its audience. | Count a repeated exposure and a conversion before exposure in a controlled dataset. |

## Business operations

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M13 Business profile](../modules/13-business-profile.md) | Check an exceptional closing time just after midnight at the correct branch. | Compare bound hours, structured data and available slots after a closure. |
| [M14 Service catalog](../modules/14-catalog.md) | Tell free, from-price and quote-only items apart on a small menu. | Retire a service and open the original agreed price on an existing booking. |
| [M15 Staff and resources](../modules/15-resources.md) | See a holiday and a calendar-sync gap as distinct reasons. | Remove an imported occurrence without removing the staff member's own break. |
| [M16 CRM](../modules/16-crm.md) | Open a probable duplicate without accidentally linking a family member. | Merge aliases, replay an event and inspect suppression and note visibility. |
| [M17 Booking](../modules/17-booking.md) | Lose a slot during checkout and keep contact inputs plus a usable next time. | Force a failed atomic move and reconcile both calendars, old hold, reminder and capacity. |
| [M18 Queue management](../modules/18-queues.md) | Distinguish a skipped ticket from one still waiting on a public display. | Call next from two desks and replay a late invitation acceptance. |
| [M19 Customer portal](../modules/19-portal.md) | Recover from an expired link and return to the intended appointment safely. | Revoke a shared file while a portal session is open. Check the next fetch and back navigation. |

## Marketing and communication

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M20 Campaigns](../modules/20-campaigns.md) | See local start and end, eligible count and exclusions before launch. | Pause halfway through a batch and reconcile completed, prevented and pending sends. |
| [M21 Funnels](../modules/21-funnels.md) | Navigate back one step without losing answers or being counted twice. | Receive confirmation after inactivity and cancel a queued recovery message. |
| [M22 Promotions](../modules/22-promotions.md) | Read why a coupon ceased to apply after changing an add-on. | Race the final use and inspect both reservation release and redemption records. |
| [M23 Email marketing](../modules/23-email.md) | Read the plain-text email and unsubscribe without signing into admin. | Compare recipient lists before and after a last-minute opt-out and a bounce. |
| [M24 SMS and WhatsApp](../modules/24-messaging.md) | Recognize the sender, destination and quiet-hour delay before sending. | Replay delivery and opt-out callbacks in reverse order. Check the next dispatch. |
| [M25 Social marketing](../modules/25-social.md) | Know which account failed and retry only that account. | Reconcile the provider reference after a worker stops between posting and local acknowledgement. |
| [M26 Unified inbox](../modules/26-inbox.md) | Visually distinguish an internal note from a customer reply before pressing Send. | Send a reply during reassignment and inspect who can see and act on the thread afterward. |
| [M27 Live chat](../modules/27-chat.md) | Switch networks during a conversation without losing the draft or the last message. | Expire staff presence while a visitor is typing. Confirm callback routing and ordering. |
| [M28 AI chatbot](../modules/28-chatbot.md) | Request a person in the middle of an automated answer. | Withdraw a knowledge source between retrieval and display and verify handoff without disclosure. |
| [M29 Reputation](../modules/29-reputation.md) | Share private feedback without being featured on the website. | Withdraw testimonial permission, warm an old release and verify every widget hides it. |

## Customer retention

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M30 Loyalty](../modules/30-loyalty.md) | See which points expire first and why the displayed balance changed. | Reverse a qualifying order after partial redemption. Check the resulting deficit and history. |
| [M31 Referrals](../modules/31-referrals.md) | Give someone a link without revealing your later purchases. | Merge the inviter and recipient before qualification. Verify the reward decision. |
| [M32 Memberships](../modules/32-memberships.md) | See the last included visit and whether cancellation restores it. | Race two redemptions and a renewal callback against the period boundary. |
| [M33 Gift cards](../modules/33-gift-cards.md) | Check a remaining balance without exposing the full code to staff. | Cancel a split payment and verify reserved value can be used exactly once. |

## Sales and service management

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M34 Quotes](../modules/34-quotes.md) | Compare a revised estimate with the previous offer before agreeing. | Open the obsolete approval link after revision. Check evidence is bound to the final text. |
| [M35 Service orders](../modules/35-orders.md) | See what is waiting on you while internal work notes stay hidden. | Reopen a completed order and reconcile downstream tasks, billing and public status. |
| [M36 Payments](../modules/36-payments.md) | Return from checkout after a lost connection and see accurate pending status. | Process settlement twice after hold expiry. Check capacity, refund disposition and movements. |
| [M37 Billing](../modules/37-billing.md) | Read a receipt on mobile and reconcile printed totals after a partial refund. | Compare seller address, original terms and ledger to a regenerated historical receipt. |
| [M38 Documents](../modules/38-documents.md) | Replace one rejected file without re-uploading accepted items. | Restore a snapshot with an old grant and ensure withdrawn access stays revoked. |
| [M39 Tasks](../modules/39-tasks.md) | Change a due time while the next staff member has the task open. | Verify a superseded reminder never fires, including after restart. |

## Automation and intelligence

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M40 Automation](../modules/40-automation.md) | Understand the reason a branch was skipped and safely resume the failed step. | Change permissions and graph version during a delay, then wake the job twice. |
| [M41 Analytics](../modules/41-analytics.md) | Open a chart as a table and reproduce its numerator and denominator. | Rebuild through a local day boundary and late refund, then compare CSV and totals. |
| [M42 Behavior analytics](../modules/42-behavior.md) | Withdraw consent while still on the article. | Inspect a synthetic marker across network, storage, playback, logs and deletion queues. |
| [M43 Tracking tools](../modules/43-tracking.md) | Scan an older printed QR after a destination edit and consent refusal. | Check the destination and absence of optional tracking under disabled analytics. |

## Customization and assistance

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M44 Brand management](../modules/44-brand.md) | Change a logo without wiping a deliberate page override. | Inspect font fallback, contrast and historical brand after release rollback. |
| [M45 Template library](../modules/45-templates.md) | Import a section twice and edit one copy. | Inspect IDs, object namespaces and external actions after cross-business template transfer. |
| [M46 Industry presets](../modules/46-presets.md) | Change the business preset without losing an edited service. | Compare module activation, old references and existing jobs after applying twice. |
| [M47 Onboarding](../modules/47-onboarding.md) | Reload setup midway from a second device and find the right next step. | Race two tabs through final setup and inspect actual domain and live-release status. |
| [M48 AI assistant](../modules/48-assistant.md) | Read an exact diff and cancel without changing the draft. | Change the target after review and ensure the previous approval cannot run. |
| [M49 Integrations](../modules/49-integrations.md) | Distinguish a connected account from one with insufficient permission. | Rotate the connection during scheduled work. Check traces and affected actions. |

## Security and platform administration

| Capability | F-U · Person using the feature | F-S · Second observer or system |
| --- | --- | --- |
| [M50 Authentication](../modules/50-authentication.md) | Recover access without exposing whether someone else has an account. | Race initial owner setup, then ensure a recovered account's old session is invalid. |
| [M51 Authorization](../modules/51-authorization.md) | See what a staff role can do at one location before applying it. | Revoke an active user's scope and inspect counts, exports, live streams and queued work. |
| [M52 Privacy](../modules/52-privacy.md) | Decline optional processing without losing access to booking. | Merge contacts, withdraw permission, restore a snapshot and check suppression. |
| [M53 Security](../modules/53-security.md) | Find the reason for an access change without seeing confidential field values. | Force a sensitive audit write to fail and verify the corresponding change was rolled back. |
| [M54 Module management](../modules/54-modules.md) | See which published action prevents disabling a feature. | Disable and re-enable after draining. Verify stale worker generation, route and search registration. |
| [M55 Background jobs](../modules/55-jobs.md) | Know whether a retry will send again or resume unfinished work. | Let a lease expire while the old worker is finishing and check the fencing result. |
| [M56 Notifications](../modules/56-notifications.md) | Read an alert on one device and see the count settle on another. | Remove the recipient's permission before opening a notification and inspect the deep link. |
| [M57 System health](../modules/57-health.md) | Tell a stale health check from a healthy one at a glance. | Interrupt one optional provider and check readiness, public output and incident recovery. |
| [M58 Backup and recovery](../modules/58-backup.md) | Identify the last proven recovery point and what later changes may be missing. | Restore into isolation without delivery credentials and verify every referenced object and balance. |
| [M59 Update management](../modules/59-updates.md) | Identify the final safe rollback step before proceeding. | Interrupt each migration boundary and demonstrate forward recovery from the last checkpoint. |
| [M60 Developer tools](../modules/60-developer.md) | Copy a real correlation ID and trace the associated event without secret values. | Request a restricted operation through the explorer. Compare grants to the public API. |
| [M61 Help center](../modules/61-help.md) | Exit a walkthrough midway and regain focus on the original control. | Change locale, release and permissions. Check outdated instructions do not link to hidden actions. |
| [M62 Website administration](../modules/62-site-admin.md) | Preview a maintenance message and still find a safe way to reopen. | With cached pages and rejected cookies, inspect closure status, script requests and private routes. |
