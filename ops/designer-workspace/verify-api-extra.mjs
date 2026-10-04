// prepare-delivery.py inserts this fragment into the pinned verify-api.mjs before
// its final report; the host's imports and lexical bindings supply these names.
/* global readFileSync:readonly, join:readonly, root:readonly, requireValue:readonly, createHash:readonly */
const operator = readFileSync(join(root, 'ops/designer-workspace/schema-operation.mjs'));
requireValue(createHash('sha256').update(operator).digest('hex') === '__OPERATOR_SHA__', 'WORKSPACE_OPERATOR_BYTES');
const workspace = await import('./server/storage/postgres/designer-workspace-schema.ts');
requireValue(workspace.designerWorkspaceChecksum === '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
  && typeof workspace.installDesignerWorkspaceSchema === 'function'
  && typeof workspace.verifyDesignerWorkspaceSchema === 'function', 'WORKSPACE_SCHEMA_IMPORT');
