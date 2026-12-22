# Operation and event index

These are planned contracts. Each row pairs an anchor operation with an important event in the same capability. The event can occur later or on a different transition. A read never implies a write. Follow the module for causality and the [API rules](README.md) for the common prefix, payloads and replay. [Event rules](events.md) define delivery and envelope. Extend this index and the eventual generated OpenAPI descriptions together when splitting work.

## Website and content

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M01](../modules/01-website.md) | `site.publish` | `POST /site/releases {baseGeneration,revisionIds,effectiveAt?} → {releaseId,state}` | `site.published.v1(releaseId,generation)` |
| [M02](../modules/02-studio.md) | `studio.edit` | `POST /designs/{id}/revisions {base,tree} → {revisionId,issues}` | `design.saved.v1(designId,revisionId)` |
| [M03](../modules/03-cms.md) | `cms.write` | `POST /collections/{key}/entries {schemaId,locale,values} → {entryId,revisionId}` | `cms.revised.v1(entryId,revisionId)` |
| [M04](../modules/04-media.md) | `media.write` | `POST /assets/{id}/finalize {uploadId,alt,focus} → {versionId,state}` | `media.ready.v1(assetId,versionId)` |
| [M05](../modules/05-navigation.md) | `navigation.edit` | `POST /menus/{id}/revisions {tree,layout} → {revisionId,unresolved}` | `menu.revised.v1(menuId,revisionId)` |
| [M06](../modules/06-seo.md) | `seo.edit` | `PUT /seo/{subject}/{locale} {title,description,canonical?,indexable,schema} → {issues}` | `seo.scanned.v1(releaseId,scanId)` |
| [M07](../modules/07-search.md) | `search.query` | `GET /search?q&locale&scope&cursor → {items,next}` | `search.indexed.v1(subject,generation)` |
| [M08](../modules/08-localization.md) | `locales.edit` | `PUT /translations/{subject}/{locale} {sourceVersion,fields,path} → {state}` | `translation.saved.v1(subject,locale,sourceVersion)` |

## Website engagement

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M09](../modules/09-engagement.md) | `engagement.manage` | `POST /placements/{id}/schedule {creativeId,window,zone} → {state}` | `placement.shown.v1(creativeId,exposureId)` |
| [M10](../modules/10-forms.md) | `forms.submit` | `POST /forms/{key}/submissions {versionId,answers,consents,source?} → {submissionId,status}` | `form.submitted.v1(submissionId,versionId)` |
| [M11](../modules/11-interactive.md) | `interactive.evaluate` | `POST /instruments/{id}/evaluate {version,answers} → {band,score?,reasons}` | `assessment.saved.v1(resultId,submissionId)` |
| [M12](../modules/12-experiments.md) | `experiments.launch` | `POST /experiments/{id}/start {weights,goal,window} → {state}` | `experiment.exposed.v1(assignmentId,variant)` |

## Business operations

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M13](../modules/13-business-profile.md) | `business.edit` | `PUT /locations/{id}/hours {week,exceptions,zone} → {version,conflicts}` | `hours.changed.v1(locationId,version)` |
| [M14](../modules/14-catalog.md) | `catalog.manage` | `PUT /services/{id}/offerings/{location} {amount?,currency,visible} → {version}` | `offering.changed.v1(serviceId,locationId,version)` |
| [M15](../modules/15-resources.md) | `resources.schedule` | `PUT /resources/{id}/shifts {zone,rules,blocks} → {version,conflicts}` | `roster.changed.v1(resourceId,version)` |
| [M16](../modules/16-crm.md) | `crm.manage` | `POST /contacts/{id}/merge {sourceId,sourceVersion,choices} → {canonicalId}` | `contact.merged.v1(sourceId,canonicalId)` |
| [M17](../modules/17-booking.md) | `booking.confirm` | `POST /holds/{id}/confirm {contactProof,termsVersion} → {bookingId,status}` | `booking.confirmed.v1(bookingId,version)` |
| [M18](../modules/18-queues.md) | `queue.operate` | `POST /locations/{id}/call-next {queueVersion} → {ticketId,number}` | `queue.called.v1(ticketId,locationId)` |
| [M19](../modules/19-portal.md) | `portal.self` | `GET /portal/appointments?cursor → {items,next}` | `portal.linked.v1(linkId)` |

## Marketing and communication

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M20](../modules/20-campaigns.md) | `campaigns.launch` | `POST /campaigns/{id}/schedule {planVersion,start,end} → {runId,status}` | `campaign.started.v1(campaignId,planId)` |
| [M21](../modules/21-funnels.md) | `funnels.publish` | `POST /funnels/{key}/versions {steps,goal,inactivityMin} → {versionId}` | `funnel.abandoned.v1(journeyId,versionId)` |
| [M22](../modules/22-promotions.md) | `offers.reserve` | `POST /offers/{id}/reservations {orderKey,pricingVersion} → {reservationId,discount,until}` | `offer.redeemed.v1(redemptionId,orderKey)` |
| [M23](../modules/23-email.md) | `email.send` | `POST /mailings/{id}/schedule {revisionId,audienceRef,at} → {runId}` | `email.statusChanged.v1(attemptId,state)` |
| [M24](../modules/24-messaging.md) | `messaging.send` | `POST /messages {channel,templateId,subjectRef,sourceKey,at} → {dispatchId,state}` | `message.statusChanged.v1(dispatchId,state)` |
| [M25](../modules/25-social.md) | `social.publish` | `POST /posts/{id}/schedule {revision,accounts,at} → {publicationIds}` | `social.published.v1(publicationId,accountId)` |
| [M26](../modules/26-inbox.md) | `inbox.reply` | `POST /threads/{id}/replies {expectedOrdinal,body,attachments?} → {messageId,state}` | `inbox.received.v1(threadId,messageId)` |
| [M27](../modules/27-chat.md) | `chat.participate` | `POST /chats/{id}/messages {clientId,text} → {ordinal,messageId}` | `chat.callbackRequested.v1(callbackId,threadId)` |
| [M28](../modules/28-chatbot.md) | `chat.assist` | `POST /chats/{id}/assist {messageId} → {answerId?,sources,disposition}` | `chatbot.handedOff.v1(threadId,handoffId)` |
| [M29](../modules/29-reputation.md) | `reviews.moderate` | `POST /feedback/{id}/publish {revision,consentId} → {testimonialId}` | `testimonial.changed.v1(testimonialId,state)` |

## Customer retention

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M30](../modules/30-loyalty.md) | `loyalty.redeem` | `POST /rewards/{id}/redeem {contactRef,sourceKey} → {entryId,balance}` | `reward.redeemed.v1(entryId,rewardId)` |
| [M31](../modules/31-referrals.md) | `referrals.create` | `POST /referrals {programId} → {inviteId,url}` | `referral.qualified.v1(attributionId)` |
| [M32](../modules/32-memberships.md) | `memberships.reserve` | `POST /memberships/{id}/usage {bookingId,units} → {usageId,remaining}` | `membership.renewed.v1(membershipId,periodId)` |
| [M33](../modules/33-gift-cards.md) | `cards.apply` | `POST /gift-cards/applications {proof,orderKey,amount} → {reservationId,remaining}` | `card.redeemed.v1(cardId,entryId)` |

## Sales and service management

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M34](../modules/34-quotes.md) | `quotes.decide` | `POST /quote-revisions/{id}/decision {outcome,evidenceId?} → {quoteId,status}` | `quote.accepted.v1(quoteId,revisionId)` |
| [M35](../modules/35-orders.md) | `orders.advance` | `POST /orders/{id}/transitions {target,reason?} → {state,version}` | `order.completed.v1(orderId,version)` |
| [M36](../modules/36-payments.md) | `payments.collect` | `POST /payments {sourceKey,purpose,pricingVersion} → {paymentId,state,checkoutUrl?}` | `payment.posted.v1(paymentId,movementId)` |
| [M37](../modules/37-billing.md) | `billing.issue` | `POST /invoices/{id}/issue {expectedTotal} → {number,balance}` | `invoice.issued.v1(invoiceId,number)` |
| [M38](../modules/38-documents.md) | `documents.review` | `POST /document-versions/{id}/review {decision,reason?} → {itemState}` | `document.reviewed.v1(itemId,versionId,state)` |
| [M39](../modules/39-tasks.md) | `tasks.assign` | `PUT /tasks/{id}/assignment {userId,due?} → {version}` | `task.assigned.v1(taskId,version)` |

## Automation and intelligence

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M40](../modules/40-automation.md) | `workflows.activate` | `POST /workflows/{id}/activate {version} → {activeVersion}` | `workflow.finished.v1(runId,state)` |
| [M41](../modules/41-analytics.md) | `analytics.read` | `GET /reports/{metric}?from&to&zone&group → {series,definition,watermark,coverage}` | `report.rebuilt.v1(metric,definition)` |
| [M42](../modules/42-behavior.md) | `behavior.review` | `GET /behavior/{release}/heatmap?viewport → {cells,sampleSize}` | `behavior.purged.v1(policyId,count)` |
| [M43](../modules/43-tracking.md) | `links.manage` | `POST /links {slug,target,utm,expires?} → {linkId,url}` | `link.followed.v1(linkId,touchId)` |

## Customization and assistance

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M44](../modules/44-brand.md) | `brand.edit` | `POST /brand/revisions {parent,tokens,logo} → {revisionId,issues}` | `brand.revised.v1(revisionId)` |
| [M45](../modules/45-templates.md) | `templates.use` | `POST /templates/{version}/apply {target,mode} → {draftIds,report}` | `template.applied.v1(versionId,runId)` |
| [M46](../modules/46-presets.md) | `presets.apply` | `POST /presets/{key}/apply {version,choices} → {runId,diff}` | `preset.applied.v1(runId,presetKey)` |
| [M47](../modules/47-onboarding.md) | `setup.manage` | `POST /setup/checks {target} → {blocking,warnings,next}` | `setup.completed.v1(releaseId)` |
| [M48](../modules/48-assistant.md) | `assistant.apply` | `POST /assistant/proposals/{id}/apply {digest,approvalRef} → {runId,state}` | `assistant.executed.v1(runId,tool,status)` |
| [M49](../modules/49-integrations.md) | `integrations.manage` | `POST /connections/{id}/test {} → {capabilities,checkedAt,state}` | `integration.checked.v1(connectionId,state)` |

## Security and platform administration

| Owner | Ability | Operation | Event payload |
| --- | --- | --- | --- |
| [M50](../modules/50-authentication.md) | `install.claim` | `POST /setup/claim {email,credential,claimProof} → {userId}` | `identity.claimed.v1(userId)` |
| [M51](../modules/51-authorization.md) | `roles.manage` | `PUT /roles/{id}/grants {userId,scopeKey,enabled} → {policyRevision}` | `policy.changed.v1(roleId,revision)` |
| [M52](../modules/52-privacy.md) | `privacy.choose` | `PUT /preferences/{purpose} {channel,choice,policyVersion} → {effective,at}` | `consent.changed.v1(decisionId,purpose)` |
| [M53](../modules/53-security.md) | `security.review` | `GET /audit?target&cursor → {items,next}` | `security.alerted.v1(alertId,severity)` |
| [M54](../modules/54-modules.md) | `modules.configure` | `POST /modules/{key}/transition {target,generation} → {state,generation}` | `module.changed.v1(key,generation,state)` |
| [M55](../modules/55-jobs.md) | `jobs.operate` | `POST /jobs/{id}/retry {expectedAttempt} → {jobId,state}` | `job.exhausted.v1(jobId,kind)` |
| [M56](../modules/56-notifications.md) | `notices.readSelf` | `POST /notices/{id}/read {} → {readAt}` | `notice.created.v1(noticeId)` |
| [M57](../modules/57-health.md) | `health.inspect` | `GET /health/detail → {checks,observedAt}` | `health.changed.v1(key,state)` |
| [M58](../modules/58-backup.md) | `backup.operate` | `POST /backups {destinationRef,kind} → {backupId,state}` | `backup.verified.v1(backupId,restoreId)` |
| [M59](../modules/59-updates.md) | `updates.apply` | `POST /upgrades {targetVersion,backupId,planDigest} → {upgradeId,stage}` | `upgrade.finished.v1(upgradeId,stage)` |
| [M60](../modules/60-developer.md) | `developer.inspect` | `GET /developer/traces/{trace} → {operations,events,deliveries}` | `extension.installed.v1(extensionId,version)` |
| [M61](../modules/61-help.md) | `help.read` | `GET /help?context&locale → {articles,guides}` | `guide.completed.v1(guideId,userId)` |
| [M62](../modules/62-site-admin.md) | `site.configure` | `PUT /site/maintenance {active,message,retryAt?} → {version}` | `site.policyChanged.v1(version)` |
