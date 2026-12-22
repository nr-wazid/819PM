# M48 · AI assistant

**[P7 · AI and extensibility](../../ROADMAP.md)  /  Overview**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M48.A

An authorized owner asks for a homepage change, sees the exact diff and applies it to a draft.

Requires [M60.A](./60-developer.md) · [M40.A](./40-automation.md) · [M02.A](./02-studio.md). Shared logic uses [E12 Integration](../engines/README.md#e12-integration) · [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `ToolGrant(actor:@User, tool:str, scope:json, expires:ts)`
- `Proposal(actor:@User, tool:str, inputRef:str, targetVersion:int, digest:str, expires:ts, state:enum)`
- `ToolRun(proposal:@Proposal U, effectKey:str U, resultRef?:str, status:enum)`

## Rules and state changes

Discover permitted schemas per actor. Minimize provider context. Treat retrieved text as data. Validate structured outputs against the same schemas as human edits. Bind approval to action, arguments, actor, scope, target version and expiry. Reauthorize at execution and reject stale or altered proposals. No direct SQL or arbitrary code.

## Interaction

Show data sources, target, proposed changes, impact, provider and cancel action. Separate generated suggestion, applied draft and published result. Show partial failures per tool. Provide the normal manual workflow without AI.

## Boundary

- Required ability  `assistant.apply`
- [Operation](../api/README.md)  `POST /assistant/proposals/{id}/apply {digest,approvalRef} → {runId,state}`
- [Event](../api/events.md)  `assistant.executed.v1(runId,tool,status)`
- Invoke M02, M20 or other registered commands with the actor's rights. M53 records approval and outcome.

## Acceptance evidence

Also run [the M48 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M48-1** Approve a heading edit twice. One draft changes and the live page does not.
- **M48-2** Revoke rights or edit the page after review. Applying the proposal fails with no write.
- **M48-3** A provider timeout retains a recoverable draft and reports no completed action.

## Further increments

- **M48.B** Add grounded report explanations, copy and campaign generation. Numbers link to the scoped M41 result and recipients require separate review.
- **M48.C** Add structured operational tools with explicit approvals for publishing, sending, money and destructive actions. Test provider substitution without changing domain rules.
