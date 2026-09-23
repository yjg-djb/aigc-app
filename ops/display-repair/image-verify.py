"""Offline compatibility and complete source inventory verification; no providers."""
import ast
import hashlib
import json
from pathlib import Path
import sys

root = Path('/app')
patch = json.loads((root / 'display-repair-source.json').read_bytes())
original = json.loads((root / 'ai-operations-source.json').read_bytes())
expected = {item['path']: {key: item[key] for key in ('bytes', 'sha256')} for item in original['files']}
expected.update(patch['patches'])
found = set()
for path in (root / 'app').rglob('*'):
    if path.is_symlink():
        raise ValueError('IMAGE_SOURCE_LINK')
    if path.is_file():
        found.add(path.relative_to(root).as_posix())
if found != set(expected):
    raise ValueError('IMAGE_SOURCE_SET')
for name, item in expected.items():
    raw = (root / name).read_bytes()
    if dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest()) != item:
        raise ValueError('IMAGE_SOURCE_BYTES')
    if name.endswith('.py'):
        ast.parse(raw)
sys.path.insert(0, str(root))
from app.runtime import create_runtime_app
from app.agents.presentation import PresentationAgent
from app.models.providers.ark_contract import ArkModelDisplayReview
from app.models.providers.ark import ArkModelProvider
from app.skills.presentation import VirtualTryOnSkill

required = ArkModelDisplayReview.model_json_schema()['required']
assert {'same_person', 'person_reference_sufficient', 'person_count', 'person_consistency_score'} <= set(required)
assert callable(create_runtime_app) and callable(PresentationAgent) and callable(ArkModelProvider) and callable(VirtualTryOnSkill)
print(json.dumps({'status': 'offline-image-verified', 'patchSourceCommit': patch['sourceCommit'],
                  'files': len(found), 'paidCalls': 0}))
