"""Finish local verification of the already-built image after Windows refused POSIX receipt fchmod."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.tmp/crowdfunding-release-20261110'
spec = importlib.util.spec_from_file_location('builder', WORK / 'build-image-template.py')
B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)
observed = json.loads((ROOT / 'ops/hotfix-0148-20261107/observed-image-receipt-v5.json').read_bytes())['receipt']
scope = json.loads(Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/deliverables/crowdfunding-cover-release-20261110-v1/release-scope.json').read_bytes())


def docker(*args, timeout=60, data=None):
    return subprocess.run(['docker', *args], input=data, capture_output=True, timeout=timeout, check=True).stdout


B.docker = docker
B.HOTFIX_COMMIT = scope['fixCommit']; B.HOTFIX_SOURCE_MANIFEST = scope['sourceManifestSha256']
parent = B.image('sha256:a2d4f769fb3d67d2a10978063547e5fb5c525f141743f3cbe928e653fed72228')
before = B.image('sha256:d156dc9d3fdca847e39adf47165f8177ce00d067c2a5e027895a4b50cddee2d9')
after = B.image('sha256:34de3f1e07dbc1eea8f272b071807285ed964ab5b5ae8ef67268c2f0676996bf')
assert len(before['RootFS']['Layers']) == len(after['RootFS']['Layers']) == 40
assert after['RootFS']['Layers'][:38] == parent['RootFS']['Layers']
assert all(after['Config'].get(k) == before['Config'].get(k) for k in B.CONFIG_KEYS)
assert after['Config']['Labels'] == B.expected_labels(before)
script = WORK / 'local-tree-check.mjs'; script.write_text(B.TREE_ROWS, encoding='utf-8')
trees = [B.tree(i['Id'], script) for i in (before, after)]
changed = sorted(n for n in set(trees[0]) | set(trees[1]) if trees[0].get(n) != trees[1].get(n))
assert changed == sorted('/app/' + n.removeprefix('payload/') for n in scope['contextChanged'] if n.startswith('payload/'))
old_proof = B.proof(before['Id'], observed['sourceManifestSha256'])
new_proof = B.proof(after['Id'], B.HOTFIX_SOURCE_MANIFEST)
counts = {k: old_proof[k] for k in ('changedServerFiles', 'addedServerFiles')}
assert dict(new_proof, sourceCommit=old_proof['sourceCommit'], **counts) == old_proof
ledger = json.loads(B.run_node(after['Id'], ['--input-type=module', '-e', B.LEDGER_CHECK]))
assert ledger['bootstrapSelectsProfileLedger'] and ledger['displayLedgerHead'] == B.DISPLAY_SCHEMA
result = dict(kind='local-docker-rehearsal-not-host-evidence', status='local-sibling-image-verified', apiImage=after['Id'],
              baselineImage=before['Id'], parentImage=parent['Id'], layers=40, changedPaths=changed, treePaths=len(trees[1]),
              apiProof=new_proof, ledger=ledger, sourceManifestSha256=B.HOTFIX_SOURCE_MANIFEST,
              serverChanged=False, mobileBuilds=0, note='Local dependency parent has 38 layers; real server parent has 2. Full image tree, mode, configuration and proofs checked. Windows receipt writer only; production retains POSIX fchmod.')
(WORK / 'local-image-receipt.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
print(json.dumps({k: result[k] for k in ('status', 'apiImage', 'layers', 'changedPaths', 'serverChanged')}))
