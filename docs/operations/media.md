# Media library (M04.A)

`media.write` is an owner bootstrap ability (owner role now has 10 rules; delegable at `installation` scope). Migration `0017_media` (schema level 18) adds `folder`, `asset`, `upload`, `blob`, `asset_version`, `variant` and `asset_usage`.

## Storage configuration

- `S3_ENDPOINT` (default `http://localhost:9000`), `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` (default `service-platform`) configure the S3-compatible object store (RustFS locally). Requests are signed with AWS Signature V4 path-style URLs; bytes are verified by SHA-256 before and after storage writes.
- `MEDIA_MAX_UPLOAD_BYTES` (default 5 MiB, max 100 MiB) bounds a single image upload. `STORAGE_QUOTA_BYTES` bounds total clean blob storage plus active upload reservations; new reservations fail with `409 STORAGE_QUOTA_EXCEEDED` once quota would be exceeded.
- The bucket must exist before publishing; local setups/verification ensure it via the signed bucket `PUT` helper (`ensureBucket`). The web server, worker and verification scripts share `@sbp/core`'s `createObjectStorage`.

## Asset and upload flow

- `POST /api/v1/assets` body `{title, alt?, tags?, visibility?}` (`public` default or `restricted`) creates a draft asset (`state:"draft"`, `currentVersionId:null`). Audit `asset.created` records ids/visibility/state only.
- `GET /api/v1/assets` lists assets; `GET /api/v1/assets/{id}` returns `{asset, versions:[{id,digest,focus,crop,uploadId,blobId,variants:[{id,recipe,blobKey,digest,size,contentType,width,height,...}]}]}`. Unknown assets return `404 ASSET_NOT_FOUND`.
- `POST /api/v1/assets/{id}/uploads` body `{filename, contentType: "image/png"|"image/jpeg"|"image/webp", size}` reserves quota and a 15-minute upload session (`state:"reserved"`, `expiresAt`) for that asset. Declared `size > MEDIA_MAX_UPLOAD_BYTES` returns `413 UPLOAD_TOO_LARGE` without creating an upload row; quota failure returns `409 STORAGE_QUOTA_EXCEEDED` and records audit `upload.quota_rejected`.
- `PUT /api/v1/uploads/{id}/content` accepts the raw image bytes (`content-type` must match the reserved type and declared byte size). Bytes are validated for PNG/JPEG/WebP magic and decoded metadata with Bun.Image before being written to `quarantine/{uploadId}`. Oversized, wrong-size, wrong-type or undecodable content is rejected (`400 UPLOAD_INVALID` / `413 UPLOAD_TOO_LARGE`), the upload is marked `rejected` with a safe error code, quota reservation is released and no version/blob/asset state becomes selectable. Valid content moves the upload to `quarantined` with SHA-256 digest, width and height; audit `upload.quarantined` and verification object read happen before success.
- `POST /api/v1/assets/{id}/finalize` body `{uploadId, alt, focus?:{x,y}}` verifies the upload belongs to the asset and is quarantined/not expired, creates an `asset_version` (and a quarantined blob row or reuses an existing clean blob for the same digest+visibility), updates asset `state:"processing"`/`currentVersionId`/`alt`, enqueues one idempotent `media.process` job (dedupe key `media.process:{uploadId}`) and returns `202 {versionId, state:"processing"}`. Repeating finalize for the same upload returns the same version (`200` with current state) and does not enqueue a duplicate job. Audit `media.finalize_requested` carries the request trace.

## Worker transformation and idempotency

- The worker claims `media.process`, verifies the quarantined object digest/type/dimensions, generates one deterministic thumbnail variant (`recipe: "thumb:256:webp:80"`, aspect-preserving fit within 256×256, WebP quality 80; metadata of the output is measured), verifies both stored objects by digest, and deletes the quarantine object after clean outputs exist.
- Clean object keys are content-addressed and visibility-scoped: `media/{visibility}/original/{digest}.{png|jpg|webp}` and `media/{visibility}/variants/thumb-256-webp-80/{variantDigest}.webp`. Blob rows are unique per `(digest, visibility)`, so identical bytes in the same visibility class reuse one blob/key while the same digest in another visibility class receives a separate blob/key.
- On success the worker atomically marks the upload `finalized`, the asset `ready`, inserts/updates one variant row per `(version, recipe)`, completes the job and appends outbox `media.ready` v1 `{assetId, versionId}` on aggregate `asset:{assetId}` (incrementing stream sequence) plus audit `media.ready` with the job trace. Replaying a completed job/restarting the worker produces no duplicate variant row, blob or `media.ready` event.
- On transient storage/transform failure the job attempt is marked failed, audit `media.process_failed` is recorded, and the job is retried (`retryAt` backoff) until `maxAttempts`; a restarted worker completes the transform once with one ready variant. The transform is deterministic so pre-existing clean/variant objects from an interrupted attempt are safely overwritten/verified.

## Variant access and versions

- `GET /api/v1/assets/{id}/variants/{recipe}/content?versionId={optional}` requires `media.write` (session) and serves verified bytes with the stored content type for the current or requested version; missing variants return `404 VARIANT_NOT_FOUND`.
- `GET /api/v1/public/assets` lists ready `public` assets with current version dimensions and variant metadata only. `GET /api/v1/public/assets/{id}/variants/{recipe}/content` serves only ready `public` assets' current version; `restricted` assets, drafts, processing/failed assets and missing variants return `404 VARIANT_NOT_FOUND` (no existence leak).
- Finalizing a new upload for an existing asset creates another version; prior versions, blobs and variants remain stored and retrievable by `?versionId=` while the public projection follows the new current version.
- `/admin/media` (linked from `/account` and `/`) creates assets, uploads/finalizes images and displays versions/variants; `/media` lists ready public media with rendered variants.

## Limits

- M04.B (folders UI/API, tags bulk upload, video/file handling), M04.C (crop/resize/compression/WebP variants, asset usage inspection and removal blocking, rollback UI) and M13/M01 bound section updates remain open. `folder` and `asset_usage` tables exist for those increments; no delete/removal API is exposed yet.
- Orphan quarantine cleanup for abandoned reservations is not scheduled (expired reservations stop counting after state transition when touched; objects from abnormal failures require operator cleanup). Playwright browser interaction evidence, independent verifier and protected CI remain unavailable.
