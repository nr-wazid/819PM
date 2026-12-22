# M27 · Live chat

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Communications**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M27.A

A visitor can reconnect to a staffed chat or request a callback when the team is offline.

Requires [M26.A](./26-inbox.md) · [M52.A](./52-privacy.md). Shared logic uses [E08 Event](../engines/README.md#e08-event) · [E13 Permission](../engines/README.md#e13-permission) · [E12 Integration](../engines/README.md#e12-integration).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Chat(thread:@Conversation U, visitorKey:str, expires:ts, state:enum, lastOrdinal:int)`
- `Callback(chat:@Chat, contactRef:str, window:json, state:enum, sourceKey:str U)`

## Rules and state changes

Scope a short-lived visitor capability to one conversation. Store messages before acknowledging and deduplicate client message IDs. Presence expires unless renewed. Preserve the same thread across WebSocket, polling and handoff. Render visitor input as safe content.

## Interaction

Show real availability, sending, delivered-to-server, reconnecting and offline states. Offer a callback time and channel with consent. Keep focus and an announced message log. Do not show an agent online from stale presence.

## Boundary

- Required ability  `chat.participate`
- [Operation](../api/README.md)  `POST /chats/{id}/messages {clientId,text} → {ordinal,messageId}`
- [Event](../api/events.md)  `chat.callbackRequested.v1(callbackId,threadId)`
- M26 owns message order using the installation's internal chat connection. M39 owns assigned follow-up.

## Acceptance evidence

Also run [the M27 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M27-1** Disconnect after sending and resume at the previous cursor. Each message appears once in order.
- **M27-2** Another visitor cannot read the thread.
- **M27-3** Staff presence expires and one callback becomes one actionable task.

## Further increments

- **M27.B** Add live staff replies, queue position and a polling fallback. A transport switch retains unread counts.
- **M27.C** Add handoff from M28 with source labels. A closed visitor session cannot receive new private replies.
