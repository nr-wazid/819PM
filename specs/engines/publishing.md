# Studio to live site

Use this for M01–M09, M44–M47 and M62. The platform owns the document, renderer, migrations and publication state. Puck is one editor adapter. The following is an illustrative stored document, never a production seed.

```json
{
  "schemaVersion": 1,
  "root": "main",
  "nodes": {
    "main": {
      "type": "layout.stack", "version": 1,
      "props": {"gap": "space.4"},
      "slots": {"content": ["hours"]}
    },
    "hours": {
      "type": "business.openingHours", "version": 1,
      "props": {"showZone": true},
      "bindings": {"source": {"port": "locations.publicHours", "key": "primary"}},
      "overrides": {"compact": {"align": "start"}}
    }
  }
}
```

## Document invariants

- Exactly one reachable root. Every child has one parent and a valid slot. No cycles or orphan nodes. Shared sections use explicit version references with dependency checks. Duplicating a subtree remaps every internal identifier.
- Node IDs survive move, translation, undo and Puck round-trip. Apply edits to an expected base. One gesture is one undo unit. On a concurrent edit show the latest and local versions with a merge or separate draft. Do not silently auto-merge a deleted node.
- Resolve theme defaults → inherited styles → node values → breakpoint-specific overrides. An absent override inherits. A deliberate reset restores the parent value. Store semantic tokens, allowed lengths, grid, typography and animation properties. Validate scoped CSS separately. Restricted script slots follow M62 review and consent controls.
- Bindings select a registered read port, stable source and field IDs, typed parameters, cardinality and fallback. Reject private projections, missing required fields, arbitrarily deep traversal and client-supplied query expressions. Actions select a typed destination, for example a form version or active service. Test signed-in editor preview against the visitor's actual visibility.
- Each adapter migration consumes a version and produces a new version. Keep original bytes and a report. Test forward conversion, repeated conversion and loading a prior published release. Reject unsupported future data on save without losing the draft.

## Publication protocol

| Step | Persist or observe | Failure and recovery |
| --- | --- | --- |
| 1. Compile | Record expected live generation, requested revisions, locale set, operator and publication time. Carry forward untouched routes. Expand reverse dependencies through layouts, menus, schemas, referenced assets, theme, translations and redirects. | Return an actionable list of invalid node, field, path and missing module IDs. No live changes. |
| 2. Prepare | Construct a full candidate manifest including public route index, pinned versions, dependency edges, digests, metadata, sitemap, access class and artifact keys. Render only changed artifacts. | Use a private staging namespace. Retry by candidate ID. Collect abandoned output only after the grace period and a reference check. |
| 3. Verify | Read every newly rendered artifact and referenced object, validate digests, resolve internal actions, probe representative routes and inspect responsive output. | One missing object fails the candidate. Continue serving the previous release. |
| 4. Promote | In one write transaction check generation, access and referenced permissions again. Atomically replace the live pointer, increment generation, append audit and publication event. | A competing publish returns conflict. Rebase explicitly. Duplicate submission returns the existing candidate. |
| 5. Deliver | Resolve a single generation per request, use immutable artifact keys, refresh caches and search projections. Check maintenance, current access, withdrawals and expiry before serving. | Fall back to authorized origin rendering for missing cache entries. Suppress stale forbidden hits. Never combine two release manifests in one page. |
| 6. Restore | Revalidate the selected retained manifest, access restrictions, dependencies and current renderer compatibility. Promote it as a new generation. | If a dependency is withdrawn, block unsafe reuse and offer repair. A website restore never rewinds bookings, contacts, grants or money. |

**Freshness classes.** Pin design, editorial content and published assets. An approved catalog or hours change triggers an automatic update of affected projections and invalidation, without asking the owner to republish. Recalculate availability, checkout amount, personal offers and customer access at action time. A stale displayed price requires explicit reconfirmation. For sensitive revocation, fail closed until authoritative state is available.

**Proof.** Keep two clients reading a multilingual page during a publish. Delay one artifact, fail one write, race a new publish and roll back under a warm cache. Compare route, header, footer, alternate links, sitemap, bindings and image digests per generation. Verify that preview URLs expire, cannot be indexed and never prime the public cache. Test again with a previously public testimonial withdrawn.
