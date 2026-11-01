# Independent encrypted object plans

The independent Linux journal now accepts immutable, encrypted pages of up to 100 exact object descriptors, and seals the complete page set before allowing a completion record. Completion format v2 is bound to the exact sealed plan. Candidate v1 completion records without this binding are rejected; no production journal migration or deployment occurred.

Pages bind the installation source, request, owner, acceptance HMAC and index. AES-256-GCM uses a separate derived key and authenticated associated data. Both object keys and original storage identities remain encrypted. The signed page list detects missing, replaced, reassigned, extra and duplicate objects. File writes retain the existing owner/permission/no-link/atomic/fsync/process-lock checks. Each page is bounded; a plan supports 4096 pages, not a 100-object account cap.

Descriptors accept only exact owned photo, material, generated-result and canonical delivery-copy namespaces. A retained copy carries its original finite deadline; a manifest is never an arbitrary key or early retained-copy deletion grant. The restore caller must still enforce the current writer/retention barrier before native IO.

Validation: 16 real Linux filesystem tests passed, zero skipped, in a read-only, network-disabled Node 24.19 container running as UID 1000. Tests include encrypted pagination/restart, pre-plan completion refusal, missing pages, page reassignment, foreign/path traversal keys, duplicates, tampering, hard/symbolic links, live/dead process locks, and expiry. Strict affected TypeScript checks passed. Node requires --experimental-transform-types for the repository's parameter-property syntax; the initial strip-only test invocation was corrected, without changing production code to bypass it.

This component alone is not full restore acceptance: concrete source enumeration, closed-entry barrier/replay, final database closure and production provisioning remain required. User uploads/deployment remain manual. Original 31 dirty files remain unchanged.
