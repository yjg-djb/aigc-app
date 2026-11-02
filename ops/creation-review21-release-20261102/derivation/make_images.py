"""Derive creation-review-21 image tooling from the committed creation-review-20 tooling by explicit replacements.

Review21 = live review20 API image + the account-deletion executor and cleanup-settle overlay (c95e55633). Every
replacement must match exactly once (or the stated count) so a changed source cannot be silently half-derived.
Run from the repository root: python ops/creation-review21-release-20261102/derivation/make_images.py <review20 dir>
"""
import json, sys
from pathlib import Path
SRC = Path(sys.argv[1]); OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
REVIEW20_PROOF = RECEIPT['apiProof']
assert RECEIPT['apiImage'] == 'sha256:4cc7ca22631edc7346cebe6213fcaeaa435e5e14bb421f1606b2fe2a803942fe'

def derive(name, reps, review_count):
    s = (SRC/name).read_text(encoding='utf-8')
    # Rename the release first; the explicit replacements below then pin parent (review19 -> review20) values.
    found = s.count('review20') + s.count('REVIEW20') + s.count('Review20')
    if review_count is not None: assert found == review_count, (name, 'review20 occurrences', found)
    print(name, 'renamed review20 occurrences:', found)
    s = s.replace('creation-review-20', 'creation-review-21').replace('review20', 'review21').replace('REVIEW20', 'REVIEW21').replace('Review20', 'Review21')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:70], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

R19_IMAGE = 'sha256:e78cf2ac2b2d36b50893f2ff5ec18464369ee1caff5fd7635b281bc30750b5f5'
R20_IMAGE = RECEIPT['apiImage']
R19_SOURCE = '61cec1988e4ed4eca9c44d4209261b75e5ad0ad2882362b251e41a21dce669cb'
R20_SOURCE = 'de516af8a547407e7ab7ee0ba1cc3266ae97a467f25312b9271077741b87ab57'  # review20 prepare-images api_context(bbab3e4ee) sourceSha256

# What review21 ships, proven inside the built image before the receipt is written.
DELETION_CHECK = """  // What this release ships: account deletion after the cooling-off period, and revoked-file cleanups that settle.
  const deletion = await load('server/storage/postgres/account-deletion-execution.ts');
  const deletionWorker = await load('server/orchestration/account-deletion-worker.ts');
  const accounts = await load('server/integrations/keycloak-native-accounts.ts');
  const nativeRuntimeSource = readFileSync(join(root, 'server/candidates/mobile-native-auth-runtime.ts'), 'utf8');
  const settles = ['server/storage/postgres/agent-company-asset-repository.ts', 'server/storage/postgres/try-on-person-media-repository.ts']
    .every(name => readFileSync(join(root, name), 'utf8').includes("then 'infinity'::timestamptz"));
  requireValue(deletion.ACCOUNT_DELETION_TABLES.length === 19 && deletion.ACCOUNT_DELETION_EXECUTION.anonymousName === '已注销用户'
    && typeof deletion.claimDueAccountDeletion === 'function' && typeof deletion.eraseAccountData === 'function'
    && typeof deletionWorker.createAccountDeletionWorker === 'function' && typeof accounts.createKeycloakAccountRemoval === 'function'
    && nativeRuntimeSource.includes('deletion.start()') && bootstrapSource.includes('reportDeletion:') && settles, 'REVIEW_ACCOUNT_DELETION');
"""

derive('prepare-images.py', [
    ("API_PARENT = '" + R19_IMAGE + "'", "API_PARENT = '" + R20_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = '3f829d592e06be0e1ec358fd20eba5abd739bd3d'", "API_PARENT_COMMIT = 'bbab3e4ee295290f2bc84965ce304dd3ecf48ac9'", 1),
    ("API_PARENT_SOURCE = '" + R19_SOURCE + "'", "API_PARENT_SOURCE = '" + R20_SOURCE + "'", 1),
    ("FILENAME = 'creation-review21-images-20261030-v1.tar.gz'", "FILENAME = 'creation-review21-images-20261102-v1.tar.gz'", 1),
    ("HERE = 'ops/creation-review21-release-20261030/'", "HERE = 'ops/creation-review21-release-20261102/'", 1),
    ("\"\"\"Seal a committed API-only account/content overlay on the observed live review19 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed account-deletion executor overlay on the observed live review20 image. No host connection.\"\"\"", 1),
    ("== 'e27d5fc7249493fbb744d05dd6a402c50d0f23fb', 'REVIEW_UNREVIEWED_SERVER_TREE')", "== SERVER_TREE, 'REVIEW_UNREVIEWED_SERVER_TREE')", 1),
    ("ENGINE = 'ido-ai-engine/backend/'", "ENGINE = 'ido-ai-engine/backend/'\nSERVER_TREE = '5b99978c7bb6b649b91c796e56d89b1ff95372e6'  # git rev-parse c95e55633:server (account-deletion executor).", 1),
    ("账号导出/状态修复与无商品店铺视频查询修复", "冷静期满后执行账号注销、清理任务不再无限重复检查", 1),
], 16)
derive("launch-template.py", [], 1)
# Review21 also starts the account-deletion worker with the sign-in runtime: one more (claim) transaction.
derive("verify-auth-hardening.mjs", [
    ("const queries = [], events = [];", "const queries = [], events = [], deletionEvents = [];", 1),
    ("send: () => {}, reportRetention: event => events.push(event), fetch:",
     "send: () => {}, reportRetention: event => events.push(event), reportDeletion: event => deletionEvents.push(event), fetch:", 1),
    ("assert.equal(transactions, 1); assert.equal(runtime.snapshot().retention.stopped, true);",
     "// One retention pass and one account-deletion claim (nothing due) under its own advisory lock.\n"
     "    assert.equal(transactions, 2); assert.equal(runtime.snapshot().retention.stopped, true);\n"
     "    assert.equal(runtime.snapshot().deletion.stopped, true); assert.equal(runtime.snapshot().deletion.lastResult, 'idle'); assert.deepEqual(deletionEvents, []);\n"
     "    assert.ok(queries.some(({ sql, params }) => sql.includes('pg_try_advisory_xact_lock') && params?.[0] === 'account-deletion-executor-v1'));", 1),
], 0)
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R19_SOURCE + "'", "const PARENT_SOURCE = '" + R20_SOURCE + "'", 1),
    ("  await verifyAuthHardening(root);\n", DELETION_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("unlicensedCharactersDeclined: true, modelCards: true,", "unlicensedCharactersDeclined: true, modelCards: true, accountDeletion: true, cleanupSettles: true,", 1),
], 4)
derive('build-images.py', [
    ("API_PARENT = '" + R19_IMAGE + "'", "API_PARENT = '" + R20_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R19_SOURCE + "'", "API_PARENT_SOURCE = '" + R20_SOURCE + "'", 1),
    ("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review19-20261030-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review20-20261030-v1')", 1),
    ("RUNTIME_MANIFEST = '7b2f5278c2e7c41c4309eddffde64ae98baef28df5174b9294def4cd373ed7c7'", "RUNTIME_MANIFEST = '1f4234cd7dfbed0987f946dcc45891077c5e228799d946dc1d7cc0d9c5baee69'", 1),
    ("RUNTIME_TEMPLATE = '84aabc6082dbef168c5e3a10eb93ea5f146d396b7fa7309c1a00e96f65198928'", "RUNTIME_TEMPLATE = '9c8ed6874118a83712286bc6e8128f7c697e72d0f4608f2b650f10b80f4b8c8c'", 1),
    # The parent is proven by its own in-image verifier (review20's), exactly as its receipt recorded.
    ("'/app/verify-review19-release-image.mjs', API_PARENT_SOURCE) == API_PARENT_PROOF", "'/app/verify-review20-release-image.mjs', API_PARENT_SOURCE) == API_PARENT_PROOF", 1),
    ("unlicensedCharactersDeclined=True, modelCards=True,", "unlicensedCharactersDeclined=True, modelCards=True, accountDeletion=True, cleanupSettles=True,", 1),
    ("# The live API image's own proof (creation-review-19, 2026-10-29 build receipt).", "# The live API image's own proof (creation-review-20, 2026-10-30 build receipt, observed-image-receipt.json).", 1),
], 8)
# The parent proof line is a single Python literal; replace it whole with review20's observed proof.
p = OUT/'build-images.py'; t = p.read_text(encoding='utf-8')
lines = [l for l in t.splitlines() if l.startswith('API_PARENT_PROOF = ')]
assert len(lines) == 1
p.write_text(t.replace(lines[0], 'API_PARENT_PROOF = ' + repr(REVIEW20_PROOF)), encoding='utf-8', newline='\n')
derive('test_images.py', [
    ("ops/creation-review21-release-20261030/{name}", "ops/creation-review21-release-20261102/{name}", 1),
    ("deliverables/creation-review21-release-20261030-images-v1", "deliverables/creation-review21-release-20261102-images-v1", 1),
    ("'/app/verify-review19-release-image.mjs'", "'/app/verify-review20-release-image.mjs'", 1),
    ("ops/creation-review19-release-20261030/observed-image-receipt.json", "ops/creation-review20-release-20261030/observed-image-receipt.json", 1),
    ("ops/creation-review19-release-20261030/observed-switch-live.json", "ops/creation-review20-release-20261030/observed-switch-live.json", 1),
    # Review21 overlay on review20 (c95e55633 vs bbab3e4ee): 10 changed, 2 added, 596 server files.
    ("(3, 0, 594))", "(10, 2, 596))", 1),
    ("'api/payload/server/storage/postgres/public-content-entity-repository.ts'", "'api/payload/server/storage/postgres/account-deletion-execution.ts'", 1),
    ("modelCards=True,", "modelCards=True, accountDeletion=True, cleanupSettles=True,", 1),
], 7)
