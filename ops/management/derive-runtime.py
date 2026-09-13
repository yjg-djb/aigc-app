"""Pure successor of the verified restartable runtime; no deployment or credentials."""
import copy
import hashlib
import json
from pathlib import PurePosixPath
import re

ID = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = '/srv/ido-mobile-candidate-v1/management-restartable-20260913-v1'
AFTER = '/srv/ido-mobile-candidate-v1/management-20260913-v2'
PARENT = '902d24743268e19712343bf7e79cad4b1cc678065115ce4498b7eaec5810d2ff'
INSTALLER = '5a8357e322f467c64afc478c76cb12c588e4330c38ff0a5f8b373bb5690918ec'
SOURCE_SCHEMA = '0121_display_try_on_v2_candidate'
TARGET_SCHEMA = '0123_management_account_domains'
PLAN = '9fba03c7e97083b4ab479584dbe458139df237bd1b60e2471f0a9e4e1a0940cf'
TEMPLATE = 'runtime/linux-runtime-template.json'


def require(value, code='MANAGEMENT_DERIVATION_REFUSED'):
    if not value:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def spec(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def relocate(raw):
    return raw.replace(BEFORE.encode(), AFTER.encode()).replace(PurePosixPath(BEFORE).name.encode(), PurePosixPath(AFTER).name.encode())


def derive(read, *, api_image, source_commit, identity, web_files, edge, edge_descriptor):
    require(re.fullmatch('[a-f0-9]{40}', source_commit))
    require(set(api_image) == {'image', 'bytes', 'sha256'} and re.fullmatch('sha256:[a-f0-9]{64}', api_image['image'])
            and type(api_image['bytes']) is int and 0 < api_image['bytes'] < 400 * 1024 * 1024
            and re.fullmatch('[a-f0-9]{64}', api_image['sha256']))
    manifest_raw, installer = read('ai-deployment-manifest.json'), read('deploy.py')
    require(sha(manifest_raw) == PARENT and sha(installer) == INSTALLER, 'MANAGEMENT_PARENT_CHANGED')
    parent = json.loads(manifest_raw)
    require(parent['destination'] == BEFORE and parent['schema'] == SOURCE_SCHEMA and len(parent['files']) == 41)
    original = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name)
        raw = read(name)
        require(spec(raw) == expected, 'MANAGEMENT_PARENT_FILE_CHANGED')
        original[name] = raw
    files = {name: relocate(raw) if name.endswith(('.py', '.mjs', '.json')) else raw for name, raw in original.items()}
    prior = json.loads(original[TEMPLATE])
    template = json.loads(files[TEMPLATE])
    services = template['compose']['services']
    env = services['api']['environment']
    require(env['APP_SCHEMA_VERSION'] == SOURCE_SCHEMA)
    require(identity['consumerIssuer'] == env['OIDC_ISSUER_URL'])
    expected_keys = {domain + '_OIDC_' + key for domain in ['STORE', 'PLATFORM'] for key in ['ISSUER_URL', 'CLIENT_ID', 'AUDIENCE', 'JWKS_URL']}
    require(set(identity['apiEnvironment']) == expected_keys)
    require(set(identity['activationEnvironment']) == {'MANAGEMENT_SUPERVISION_ENABLED', 'MANAGEMENT_ACCOUNTS_ENABLED', 'APP_SCHEMA_VERSION'})
    require(identity['activationEnvironment'] == {'MANAGEMENT_SUPERVISION_ENABLED': 'true', 'MANAGEMENT_ACCOUNTS_ENABLED': 'true', 'APP_SCHEMA_VERSION': TARGET_SCHEMA})
    require(not any(key in env for key in expected_keys | {'MANAGEMENT_SUPERVISION_ENABLED', 'MANAGEMENT_ACCOUNTS_ENABLED'}))
    for domain in ['store', 'platform']:
        issuer = f'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-{domain}'
        values = identity['apiEnvironment']
        require(values[domain.upper() + '_OIDC_ISSUER_URL'] == issuer
                and values[domain.upper() + '_OIDC_JWKS_URL'] == issuer + '/protocol/openid-connect/certs'
                and values[domain.upper() + '_OIDC_AUDIENCE'] == 'ido-' + domain + '-api'
                and values[domain.upper() + '_OIDC_CLIENT_ID'] == 'ido-' + domain)
    env.update(identity['apiEnvironment'], **identity['activationEnvironment'], APP_RELEASE_SHA=source_commit)
    services['api']['image'] = api_image['image']
    require({realm['realm'] for realm in identity['realms']} == {'ido-store', 'ido-platform'} and len(identity['realms']) == 2)
    added_launchers = []
    for realm in identity['realms']:
        require(not realm.get('users') and not realm.get('smtpServer') and not realm.get('registrationAllowed'))
        name = realm['realm'] + '-realm.json'
        raw = json.dumps(realm, indent=2).encode() + b'\n'
        files[f'release/{ID}/{name}'] = raw
        added_launchers.append({'name': name, **spec(raw)})
        services['identity']['volumes'].append({'type': 'bind', 'source': f'{AFTER}/release/{ID}/{name}',
            'target': '/opt/keycloak/data/import/' + name, 'read_only': True, 'bind': {'create_host_path': False}})
    require(edge_descriptor['format'] == 'ido-management-edge-v1' and spec(edge) == {key: edge_descriptor[key] for key in ['bytes', 'sha256']})
    require(edge_descriptor['webMount'] == '/candidate-management-web' and edge_descriptor['realmAdditions'] == ['ido-store', 'ido-platform'])
    require(edge_descriptor['baselineSha256'] == sha(original[f'release/{ID}/remote-edge.mjs']))
    web_manifest = web_files['management-web-manifest.json']
    require(sha(web_manifest) == edge_descriptor['webManifestSha256'])
    web = json.loads(web_manifest)
    require(web['origin'] == 'https://staging.fcztcx.com' and web['basePath'] == '/manage/')
    require(web['environment'] == {**identity['webEnvironment'], 'VITE_APP_RUNTIME_MODE': 'staging',
        'VITE_API_BASE_URL': 'https://staging.fcztcx.com/mobile-candidate/app-api'})
    require(set(web_files) == {'management-web-manifest.json'} | {file['path'] for file in web['files']})
    for file in web['files']:
        require(re.fullmatch(r'(?:index\.html|\.vite/manifest\.json|assets/[A-Za-z0-9_-]+\.[A-Za-z0-9]+)', file['path']))
        require(spec(web_files[file['path']]) == {key: file[key] for key in ['bytes', 'sha256']})
    files.update({'management-web/' + name: raw for name, raw in web_files.items()})
    files[f'release/{ID}/remote-edge.mjs'] = edge
    services['edge']['volumes'].append({'type': 'bind', 'source': AFTER + '/management-web',
        'target': '/candidate-management-web', 'read_only': True, 'bind': {'create_host_path': False}})
    # The supervisor previously knew only single-file launchers. A directory
    # mount must be verified member-by-member, never skipped or treated as a tar
    # launcher. Keep the ordinary mount checks unchanged for all other mounts.
    web_specs = {name: spec(raw) for name, raw in sorted(web_files.items())}
    marker = b'        spec = expected.get(PurePosixPath(mount["source"]).name)'
    require(files['runtime/linux-start.py'].count(marker) == 1)
    branch = f'''        if mount["source"] == {str(AFTER + '/management-web')!r}:
            require(service.get("labels", {{}}).get("io.ido.mobile-candidate-role") == "edge"
                    and mount == {{"type": "bind", "source": {str(AFTER + '/management-web')!r},
                        "target": "/candidate-management-web", "read_only": True,
                        "bind": {{"create_host_path": False}}}}, "START_MANAGEMENT_WEB_MOUNT_INVALID")
            matches = [m for m in container.get("Mounts", []) if m.get("Destination") == "/candidate-management-web"]
            require(len(matches) == 1 and matches[0].get("Type") == "bind" and matches[0].get("RW") is False
                    and matches[0].get("Source") == mount["source"], "START_MANAGEMENT_WEB_INSPECT_MISMATCH")
            for name, pinned in {web_specs!r}.items():
                target = "/candidate-management-web/" + name
                raw = command(["container", "cp", identifier + ":" + target, "-"])
                result.append(verify_copied_file(raw, target, pinned))
            continue
'''.encode()
    files['runtime/linux-start.py'] = files['runtime/linux-start.py'].replace(marker, branch + marker)
    for name in ['operations/api-start.mjs', f'release/{ID}/api-start.mjs']:
        require(files[name].count(SOURCE_SCHEMA.encode()) == 1)
        files[name] = files[name].replace(SOURCE_SCHEMA.encode(), TARGET_SCHEMA.encode())
    for launcher in template['launchers']:
        launcher.update(spec(files[f'release/{ID}/' + launcher['name']]))
    template['launchers'].extend(added_launchers)
    # Reverse only the intended service deltas and relocation: everything else must match byte-derived data.
    restored = json.loads(canonical(template).replace(AFTER.encode(), BEFORE.encode()))
    restored['launchers'] = copy.deepcopy(prior['launchers'])
    for role in ['api', 'identity', 'edge']:
        restored['compose']['services'][role] = copy.deepcopy(prior['compose']['services'][role])
    require(restored == prior, 'MANAGEMENT_UNRELATED_RUNTIME_CHANGE')
    for role in ['api', 'identity', 'edge']:
        check = copy.deepcopy(services[role])
        original_role = json.loads(relocate(original[TEMPLATE]))['compose']['services'][role]
        if role == 'api':
            check['image'], check['environment'] = original_role['image'], original_role['environment']
        else:
            check['volumes'] = check['volumes'][:-2 if role == 'identity' else -1]
        require(check == original_role, 'MANAGEMENT_UNRELATED_SERVICE_CHANGE')
    files['operations/api-environment.json'] = canonical(env)
    files['operations/deployment-common.py'], count = re.subn(rb"(?m)^API = 'sha256:[a-f0-9]{64}'\r?$",
        ("API = '" + api_image['image'] + "'").encode(), files['operations/deployment-common.py'])
    require(count == 1)
    files[TEMPLATE] = canonical(template)
    require(files['runtime/linux-runtime.py'].count(parent['newTemplateSha256'].encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(parent['newTemplateSha256'].encode(), sha(files[TEMPLATE]).encode())
    manifest = {**parent, 'destination': AFTER, 'parentManifestSha256': PARENT, 'schema': TARGET_SCHEMA,
        'apiSourceCommit': source_commit, 'oldTemplateSha256': parent['newTemplateSha256'], 'newTemplateSha256': sha(files[TEMPLATE]),
        'images': {**parent['images'], 'api-image.tar.gz': api_image},
        'managementIntegration': {'operatorRequired': 'management-switch', 'upgradePlanSha256': PLAN,
            'webManifestSha256': sha(web_manifest), 'independentRealms': ['ido-store', 'ido-platform'],
            'firstPlatformIdentityEnrolled': False, 'dualDatabaseBackupRequired': True, 'deploymentReady': False},
        'files': {name: spec(raw) for name, raw in sorted(files.items())}}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    require(installer.count(PARENT.encode()) == 1)
    files['deploy.py'] = relocate(installer).replace(PARENT.encode(), sha(files['ai-deployment-manifest.json']).encode())
    for name, raw in files.items():
        if name.endswith('.py'):
            compile(raw, name, 'exec')
    return files
