"""Prepare an immutable, separately authorized designer grant. No I/O or execution.

The caller supplies the actual activation time only after a maintenance scope is
approved. This never edits the expired grant, resets its counter, renews review
evidence, or enables additional image/model/review budgets.
"""
import ast
import copy
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import PurePosixPath
import re

BEFORE = '/srv/ido-mobile-candidate-v1/phone-login-20260922-v1'
AFTER = '/srv/ido-mobile-candidate-v1/designer-feedback-20260922-v1'
PARENT = 'e343cba73dfcd7a2772dcb1bec4be0140a4bb8e0fe0f89a86fb54fd7cb5afeaa'
MANIFEST = 'ai-deployment-manifest.json'
TEMPLATE = 'runtime/linux-runtime-template.json'


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_GRANT_DERIVATION_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False).encode()


def spec(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def derive(read, *, starts_at, source_commit):
    require(isinstance(starts_at, str) and bool(re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ', starts_at)))
    require(isinstance(source_commit, str) and bool(re.fullmatch(r'[a-f0-9]{40}', source_commit)))
    start = datetime.strptime(starts_at, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    expires_at = (start + timedelta(days=7)).strftime('%Y-%m-%dT%H:%M:%SZ')
    raw = read(MANIFEST)
    require(sha(raw) == PARENT)
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['schema'] == '0138_designer_order_intents')
    old = {}
    for name, pin in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name and ':' not in name and str(path) == name)
        old[name] = read(name)
        require(spec(old[name]) == pin)
    files = {name: data if name.startswith('management-web/') else data.replace(BEFORE.encode(), AFTER.encode()) for name, data in old.items()}
    release = files['runtime/linux-release.py'].decode()
    nodes = [n for n in ast.walk(ast.parse(release)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'))
    literal = ast.get_source_segment(release, nodes[0].value)
    require(release.count(literal) == 1)
    files['runtime/linux-release.py'] = release.replace(literal, repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))).encode()
    template = json.loads(files[TEMPLATE])
    env = template['compose']['services']['api']['environment']
    require(env['AGENT_APP_DESIGNER_ENABLED'] == 'true' and env['AGENT_APP_DESIGNER_MAX_CALLS'] == '30'
            and env['AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT'] == '2026-09-14T12:00:00Z')
    grant = {'startsAt': starts_at, 'expiresAt': expires_at, 'maximumCalls': 23, 'dailyUserLimit': 23,
             'sourceCommit': source_commit, 'previousManifest': PARENT}
    grant['id'] = 'designer-feedback-' + sha(canonical(grant))[:32]
    require(grant['id'] != env['AGENT_APP_DESIGNER_ALLOWANCE_ID'])
    env.update(AGENT_APP_DESIGNER_ALLOWANCE_ID=grant['id'], AGENT_APP_DESIGNER_MAX_CALLS='23',
               AGENT_APP_DESIGNER_DAILY_USER_LIMIT='23', AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT=expires_at)
    files[TEMPLATE] = canonical(template)
    require(files['runtime/linux-runtime.py'].count(parent['newTemplateSha256'].encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(parent['newTemplateSha256'].encode(), sha(files[TEMPLATE]).encode())
    result = {**copy.deepcopy(parent), 'destination': AFTER, 'parentManifestSha256': PARENT,
              'oldTemplateSha256': parent['newTemplateSha256'], 'newTemplateSha256': sha(files[TEMPLATE]),
              'designerGrantProposal': {**grant, 'oldGrantChanged': False, 'imageBudgetChanged': False,
                                        'reviewBudgetChanged': False, 'executionAuthorized': False}}
    result['files'] = {name: spec(data) for name, data in sorted(files.items())}
    files[MANIFEST] = canonical(result)
    for name, data in files.items():
        if name.endswith('.py'):
            compile(data, name, 'exec')
    return files
