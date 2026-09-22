"""Pure continuous-AI successor from pinned local service/web artifacts.

Does not install, enable budgets, mint acceptance, start services or open business.
The new probe ID names a FUTURE receipt, never evidence of a completed review.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/phone-login-20260922-v1'
AFTER = '/srv/ido-mobile-candidate-v1/ai-operations-20260923-v1'
PARENT = 'e343cba73dfcd7a2772dcb1bec4be0140a4bb8e0fe0f89a86fb54fd7cb5afeaa'
SOURCE = '1add9f39623040ee584253603476624e3a4c8769'
API = 'sha256:8191bb8a487a04271878e3fe59b374c2c5c3b206f9e5a4a013f269e619d27976'
AGENT = 'sha256:ff8ace176239eb0c57c2631f8fedc9085afc692dffbe1e9ab69cdcd1c2d11d7d'
OLD_API = 'sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55'
OLD_AGENT = 'sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84'
SCHEMA = 'b1eb145cdd63498011037939e4575bd53883d24496e5f11b1dc64b858e0d4f9e'
WEB = 'debb1b4e747c81bd40ef6318322a7c23fd4b91b6d140b0990a8eb89c57ef6c5e'
PROBE_ID = '1ed0bab1-2ae0-4c04-9310-947f697ad008'
SCOPE = '3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528'
MANIFEST = 'ai-deployment-manifest.json'
TEMPLATE = 'runtime/linux-runtime-template.json'
RELEASE = 'release/34bcd68236c945dcaa6c181b1d505867/'


def require(ok):
    if ok is not True:
        raise ValueError('AI_OPERATIONS_DERIVATION_REFUSED')


def sha(raw): return hashlib.sha256(raw).hexdigest()
def spec(raw): return {'bytes': len(raw), 'sha256': sha(raw)}
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def ordered(value): return json.dumps(value, separators=(',', ':'), allow_nan=False).encode()


def safe_name(name):
    p = PurePosixPath(name)
    require(not p.is_absolute() and '..' not in p.parts and '\\' not in name and ':' not in name and str(p) == name)


def replace_once(raw, before, after):
    require(raw.count(before) == 1)
    return raw.replace(before, after)


def replace_literal(raw, expected, replacement):
    source = raw.decode()
    matches = []
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, (ast.Dict, ast.Tuple)):
            continue
        try:
            if ast.literal_eval(node) == expected:
                matches.append(ast.get_source_segment(source, node))
        except (ValueError, TypeError):
            pass
    require(len(matches) == 1)
    return replace_once(raw, matches[0].encode(), repr(replacement).encode())


def derive(read, web_read):
    parent_raw = read(MANIFEST)
    require(sha(parent_raw) == PARENT)
    parent = json.loads(parent_raw)
    require(parent['destination'] == BEFORE and parent['schema'] == '0138_designer_order_intents' and len(parent['files']) == 88)
    old = {}
    for name, pin in parent['files'].items():
        safe_name(name)
        old[name] = read(name)
        require(spec(old[name]) == pin)
    web_raw = web_read('management-web-manifest.json')
    require(sha(web_raw) == WEB)
    web, prior_web = json.loads(web_raw), json.loads(old['management-web/management-web-manifest.json'])
    require(all(web[key] == prior_web[key] for key in ('format', 'origin', 'basePath', 'environment')))
    new_web = {'management-web-manifest.json': web_raw}
    for entry in web['files']:
        name = entry['path']; safe_name(name)
        require(name not in new_web)
        new_web[name] = web_read(name)
        require(spec(new_web[name]) == {'bytes': entry['bytes'], 'sha256': entry['sha256']})
    files = {name: raw.replace(BEFORE.encode(), AFTER.encode()) if name.endswith(('.py', '.mjs', '.json')) else raw
             for name, raw in old.items() if not name.startswith('management-web/')}
    files['runtime/linux-release.py'] = replace_literal(files['runtime/linux-release.py'],
        ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'),
        ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))
    files['runtime/linux-start.py'] = replace_literal(files['runtime/linux-start.py'],
        {name.removeprefix('management-web/'): spec(raw) for name, raw in old.items() if name.startswith('management-web/')},
        {name: spec(raw) for name, raw in sorted(new_web.items())})
    files[RELEASE+'remote-edge.mjs'] = replace_once(files[RELEASE+'remote-edge.mjs'],
        sha(old['management-web/management-web-manifest.json']).encode(), WEB.encode())
    template = json.loads(files[TEMPLATE]); baseline = copy.deepcopy(template)
    api, agent = template['compose']['services']['api'], template['compose']['services']['agent']
    require(api['image'] == OLD_API and agent['image'] == OLD_AGENT)
    api['image'], agent['image'] = API, AGENT
    api['environment']['AI_OPERATIONS_ENABLED'] = 'true'
    api['environment']['APP_RELEASE_SHA'] = SOURCE
    agent['environment'].update(AI_OPERATIONS_ENABLED='true', AI_OPERATIONS_SCHEMA_SHA256=SCHEMA)
    old_contract = files[RELEASE+'designer-deployment-contract.json']
    contract = json.loads(old_contract)
    require(contract['sourceCommit'] == baseline['compose']['services']['api']['environment']['APP_RELEASE_SHA'])
    contract['sourceCommit'] = SOURCE
    # The server checks the ordered JSON bytes of this contract, not canonical key order.
    contract_raw = ordered(contract)
    api['environment']['DESIGNER_DEPLOYMENT_CONTRACT_SHA256'] = sha(contract_raw)
    for prefix in (RELEASE, 'operations/'):
        require(files[prefix+'designer-deployment-contract.json'] == old_contract)
        files[prefix+'designer-deployment-contract.json'] = contract_raw
        files[prefix+'api-start.mjs'] = replace_once(files[prefix+'api-start.mjs'],
            b'69717a06-9661-4654-84f0-3d023aa994cd', PROBE_ID.encode())
    environment = json.loads(files['operations/api-environment.json'])
    environment.update({key: api['environment'][key] for key in ('AI_OPERATIONS_ENABLED','APP_RELEASE_SHA','DESIGNER_DEPLOYMENT_CONTRACT_SHA256')})
    files['operations/api-environment.json'] = canonical(environment)
    for launcher in template['launchers']:
        launcher.update(spec(files[RELEASE+launcher['name']]))
    # Account realms, permissions, SDK/payment choices, old allowances and all
    # private media/signature TTLs remain equal to the pinned parent.
    restored = copy.deepcopy(template)
    restored['launchers'] = baseline['launchers']
    for name in ('api', 'agent'):
        restored['compose']['services'][name]['image'] = baseline['compose']['services'][name]['image']
        restored['compose']['services'][name]['environment'] = baseline['compose']['services'][name]['environment']
    require(restored == baseline)
    files[TEMPLATE] = canonical(template)
    files['runtime/linux-runtime.py'] = replace_once(files['runtime/linux-runtime.py'],parent['newTemplateSha256'].encode(),sha(files[TEMPLATE]).encode())
    files.update({'management-web/'+name: raw for name, raw in new_web.items()})
    result = copy.deepcopy(parent)
    result.update(destination=AFTER,parentManifestSha256=PARENT,oldTemplateSha256=parent['newTemplateSha256'],newTemplateSha256=sha(files[TEMPLATE]),apiSourceCommit=SOURCE)
    require(result['images'].pop('api-image.tar.gz')['image'] == OLD_API)
    require(result['images'].pop('agent-python-image.tar')['image'] == OLD_AGENT)
    result['images'].update({
        'api-image.tar': dict(image=API,bytes=85742592,sha256='5bf94d003ea46e4adf66cfb35d71656d0c6bfea533d7bfd5689f5cc14ee8e547'),
        'agent-image.tar': dict(image=AGENT,bytes=90470400,sha256='6f08f8843b31e2aaa5916360484e984ac93b01779fe69b49e473649a1c539c13')})
    result['managementIntegration']['webManifestSha256'] = WEB
    result['continuousAiOperations'] = dict(sourceCommit=SOURCE,apiImage=API,agentImage=AGENT,operationsSchemaSha256=SCHEMA,
        probeId=PROBE_ID,reviewScope=SCOPE,acceptanceId=sha(ordered(dict(scopeHash=SCOPE,probeId=PROBE_ID))),
        activationRequired=True,activationPerformed=False,systemModelsRestored=False,deploymentReady=False,
        oldAllowanceRecordsChanged=False,installationPackagesBuilt=0)
    result['files'] = {name: spec(raw) for name, raw in sorted(files.items())}
    files[MANIFEST] = canonical(result)
    for name, raw in files.items():
        if name.endswith('.py'): compile(raw, name, 'exec')
    return files
