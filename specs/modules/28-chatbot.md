# M28 · AI chatbot

**[P7 · AI and extensibility](../../ROADMAP.md)  /  Communications**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M28.A

A visitor asks about opening hours, receives an answer with a live source or is handed to staff.

Requires [M27.A](./27-chat.md) · [M48.A](./48-assistant.md) · [M07.A](./07-search.md). Shared logic uses [E10 Search](../engines/README.md#e10-search) · [E12 Integration](../engines/README.md#e12-integration) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `KnowledgeSource(subject:str, revision:str, approvedBy:@User, enabled:bool, U(subject,revision))`
- `Answer(thread:@Conversation, message:@Message U, sourceVersions:json, disposition:enum)`
- `Handoff(thread:@Conversation, reason:str, status:enum)`

## Rules and state changes

Retrieve only approved, current public material. Recheck source visibility before display. When unsupported, sensitive or ambiguous, decline to infer and offer a human. Never promise a slot or make medical or legal determinations. Obtain permission before lead capture. Stop bot replies after handoff.

## Interaction

Clearly label automated answers, show source links and a human option. Offer an offline callback and lead form with minimal fields. Preserve continuity without exposing internal staff notes.

## Boundary

- Required ability  `chat.assist`
- [Operation](../api/README.md)  `POST /chats/{id}/assist {messageId} → {answerId?,sources,disposition}`
- [Event](../api/events.md)  `chatbot.handedOff.v1(threadId,handoffId)`
- Use M07 scoped retrieval and M27 transport. M10 handles consented contact capture. M26 receives one handoff.

## Acceptance evidence

Also run [the M28 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M28-1** A question about hours cites the published branch page.
- **M28-2** Retracting the only source results in no unsupported answer or private fallback.
- **M28-3** Provider outage or a human request opens one continuing staff conversation.

## Further increments

- **M28.B** Enable multilingual retrieval and explicit lead capture. Declining capture leaves help available.
- **M28.C** Exercise human takeover and recovery after disconnect. A delayed model response cannot interrupt the assigned agent.
