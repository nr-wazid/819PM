# M26 · Unified inbox

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Communications**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M26.A

Two staff members can triage a customer conversation without sending competing replies.

Requires [M23.A](./23-email.md) · [M24.A](./24-messaging.md) · [M16.A](./16-crm.md). Shared logic uses [E12 Integration](../engines/README.md#e12-integration) · [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Conversation(channel:str, connection:@Connection, remoteKey:str, contact?:@Contact, assigned?:@User, state:enum, U(connection,remoteKey))`
- `Message(thread:@Conversation, ordinal:int, sourceKey:str U, direction:enum, bodyRef:str, visibility:enum, U(thread,ordinal))`
- `ReadCursor(thread:@Conversation, user:@User, ordinal:int, U(thread,user))`

## Rules and state changes

Deduplicate inbound events by provider identity. Match threads by channel and verified remote ID. An internal channel uses an installation-scoped connection with no external credentials. Keep uncertain contacts unlinked. Claim assignment by version and require fresh state before reply. Internal notes never enter outbound rendering. A new inbound message can reopen a resolved conversation.

## Interaction

Provide unassigned, mine and team lists, unread markers, a timeline, clearly distinct internal note composer and channel-specific reply availability. Keep a failed draft recoverable and show who took ownership.

## Boundary

- Required ability  `inbox.reply`
- [Operation](../api/README.md)  `POST /threads/{id}/replies {expectedOrdinal,body,attachments?} → {messageId,state}`
- [Event](../api/events.md)  `inbox.received.v1(threadId,messageId)`
- M23 and M24 own external delivery. M16 receives a permitted timeline reference.

## Acceptance evidence

Also run [the M26 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M26-1** An inbound message appears once and the assigned agent can reply through its original channel.
- **M26-2** Two simultaneous assignment attempts produce one owner and one refreshed view.
- **M26-3** Duplicate inbound delivery leaves unread state unchanged after reading.

## Further increments

- **M26.B** Add safe file references, notes, templates and filters. Outbound content never includes staff-only notes.
- **M26.C** Connect M27 live and offline requests. A transfer retains message order and revokes the former restricted agent's view.
