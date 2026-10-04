# Phase31 Node staging status

This is a staging plan and source inventory, not execution evidence. No staged Node tests have been executed yet, and none of these Node files have been copied to the actual worktree.

The actual service keeps its original source snapshot, owner, review claim, storage identity and hash checks. The required decoder capability adds authenticated full decoding before quarantine upload, new review claim, recovered allow CAS, and approved-object publication recovery. Existing available reads and rejected decisions keep their existing behavior. Upload admission is re-read after the decoder wait; original repository CAS gates remain authoritative for claim, review and publication.

The creative Agent request helper's optional binary mode preserves original image bytes and returns bounded HTTP status/body to the specialized receipt parser. Its existing default JSON behavior, authentication, redirect refusal, response bounds and cancellation remain in place. The specialized adapter issues no retry, alternate request or magic-byte fallback.

## Shared endpoint contract

- POST `/api/v1/media/image-validation`; the captured creative base URL already includes `/api/v1`.
- Existing creative service bearer token, binary `Content-Type`, exact `Content-Length`, lowercase `X-Content-Sha256`.
- Success is exactly `{policy,sha256,byteLength,contentType,width,height,frames}` with policy `decoded-still-v1`, full original binding, positive integer dimensions with at most 16,777,216 pixels, and frames 1.
- Only exact HTTP422 `{detail:{code:"IMAGE_VALIDATION_CONTENT_INVALID"}}` is classified as a content rejection. Missing endpoint, auth, malformed receipts and other failures remain unavailable. Agreed HTTP504 decoder timeout and transport timeout remain explicit timeout failures. Caller cancellation keeps the caller's reason.
- Node request deadline is the lower of existing configured Agent timeout and 25,000 ms. Python separately owns bounded read/decode capacity; no Node retry is added.
- Resource preflight sends the committed valid 73-byte 2 by 2 PNG through this same adapter and requires its exact dimensions. It does not invoke moderation, generation or real user media.

## Node source inventory

New production:
- `server/context/image-validation.ts`
- `server/integrations/creative-agent-image-validator.ts`

Changed production:
- `server/integrations/creative-agent-http.ts`
- `server/orchestration/try-on-person-media-service.ts`
- `server/candidates/agent-app-resources.ts`

New tests and fixture:
- `tests/fixtures/person-photo-image-validator.ts`
- `tests/unit/creative-agent-image-validator.test.ts`
- `tests/unit/person-photo-image-validation.test.ts`
- `tests/unit/person-photo-image-validation-resources.test.ts`

Compatibility fixture updates:
- `tests/fixtures/agent-safety-review.ts`: use the already committed valid 73-byte PNG, replacing the old bad-CRC image.
- `tests/unit/person-photo-review-recovery.test.ts`: explicit exact synthetic decoder capability.
- `tests/integration/person-photo-review-recovery-postgres.test.ts`: same explicit exact synthetic capability; real journal/storage-recovery assertions remain intact.
- `tests/integration/designer-purchase-source-postgres.test.ts`: explicit failing capability in the unused personal-photo service port; unexpected photo validation remains an error.

## Verification planned after checkpoint31

Capture real baseline failures against the existing service/resource implementations before replacing them. The staged new service/resource tests can run after only adding their fixtures and type-only port; they must not be described as passing before execution. Then copy exact staged files, run the three new units plus relevant existing fixture consumers, standalone strict/noUncheckedIndexedAccess for new tests, root type checks and target lint. Root owns full verification and deployment documentation. Any transient verification configuration or baseline copies must stay out of final source.

No APP UI, native configuration, dependency, package build, schema, migration, deployment, external service or real storage change is included in this staging work.
