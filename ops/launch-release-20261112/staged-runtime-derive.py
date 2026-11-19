"""Pure staged runtime and final-order systemd override rendering. Never installs."""
import ast
import copy
import hashlib
import json
import re
import uuid
from pathlib import PurePosixPath

ID = '34bcd68236c945dcaa6c181b1d505867'
SOURCE = '5b8f22741c25ff07b4ed0a75aa5667d47695ba01'
BEFORE = '/srv/ido-mobile-candidate-v1/launch-readiness-20261112-v1'
AFTER = '/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1'
MANIFEST = 'ai-deployment-manifest.json'
TEMPLATE = 'runtime/linux-runtime-template.json'
PLAN = 'runtime/staged-plan.json'
MODULES = ('staged-owner.py', 'staged-protocol.py', 'staged-runner.py')
MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'
OVERRIDE = 'zz-0149-staged.conf'
CREDENTIALS = {name: '/etc/ido-mobile-candidate-v1/' + name + '.cred' for name in ('runtime', 'tls', 'ai')}


def require(ok, code):
    if ok is not True: raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def pin(raw):
    return dict(bytes=len(raw), sha256=sha(raw))


def digest(value):
    return type(value) is str and re.fullmatch('[a-f0-9]{64}', value) is not None


def decode(raw):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, 'STAGED_DERIVE_DUPLICATE_JSON')
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs,
        parse_constant=lambda _: (_ for _ in ()).throw(ValueError('STAGED_DERIVE_NONFINITE_JSON')))


def verify(files, pins, destination, count):
    require(type(files) is dict and len(files) == count and type(pins) is dict
            and set(pins) == {'manifest', 'template'} and all(digest(v) for v in pins.values()), 'STAGED_DERIVE_INPUT')
    require(sha(files[MANIFEST]) == pins['manifest'] and sha(files[TEMPLATE]) == pins['template'], 'STAGED_DERIVE_PINS')
    manifest = decode(files[MANIFEST])
    require(manifest['destination'] == destination and manifest['executionId'] == ID
            and manifest['schema'] == '0149_ai_experience_admission'
            and manifest['apiSourceCommit'] == SOURCE and manifest['newTemplateSha256'] == pins['template']
            and manifest['deploymentReady'] is False, 'STAGED_DERIVE_SCOPE')
    require(set(manifest['files']) == set(files) - {MANIFEST}, 'STAGED_DERIVE_MEMBERS')
    for name, expected in manifest['files'].items():
        require(type(name) is str and name and not name.startswith('/') and '\\' not in name
                and all(p not in ('', '.', '..') for p in name.split('/')) and ':' not in name, 'STAGED_DERIVE_PATH')
        require(type(files[name]) is bytes and pin(files[name]) == expected, 'STAGED_DERIVE_FILE')
    template = decode(files[TEMPLATE])
    require(template['releaseDirectory'] == destination + '/release/' + ID, 'STAGED_DERIVE_TEMPLATE')
    require(template['credentials']['directory'] == '/run/credentials/' + MAIN, 'STAGED_DERIVE_CREDENTIALS')
    for row in template['launchers']:
        require(pin(files['release/' + ID + '/' + row['name']]) == {key: row[key] for key in ('bytes', 'sha256')}, 'STAGED_DERIVE_LAUNCHER_PIN')
    anchors = [node for node in ast.walk(ast.parse(files['runtime/linux-runtime.py'])) if isinstance(node, ast.Assign)
        and any(isinstance(target, ast.Name) and target.id == 'TEMPLATE_SHA256' for target in node.targets)]
    require(len(anchors) == 1 and ast.literal_eval(anchors[0].value) == pins['template'], 'STAGED_DERIVE_RUNTIME_ANCHOR')
    return manifest, template


def derive(files, pins, modules, module_pins, *, authority, operation):
    """Caller authenticates image/source/authority evidence; no observation JSON authority."""
    require(digest(authority) and type(operation) is str and str(uuid.UUID(operation)) == operation, 'STAGED_DERIVE_OPERATION')
    original, _ = verify(files, pins, BEFORE, 112)
    require(type(modules) is dict and set(modules) == set(MODULES) and set(module_pins) == set(MODULES), 'STAGED_DERIVE_MODULES')
    for name, raw in modules.items():
        require(type(raw) is bytes and 0 < len(raw) <= 100000 and pin(raw) == module_pins[name], 'STAGED_DERIVE_MODULE_PIN')
        compile(raw, name, 'exec')
    output = {name: raw.replace(BEFORE.encode(), AFTER.encode()) for name, raw in files.items()}
    # ROOT_PARTS is a tuple rather than one absolute string; rewrite its exact AST literal.
    name = 'runtime/linux-release.py'
    text = output[name].decode()
    nodes = [node for node in ast.walk(ast.parse(text)) if isinstance(node, ast.Assign)
        and any(isinstance(target, ast.Name) and target.id == 'ROOT_PARTS' for target in node.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'STAGED_DERIVE_RELEASE_ROOT')
    old = ast.get_source_segment(text, nodes[0].value)
    require(text.count(old) == 1, 'STAGED_DERIVE_RELEASE_ANCHOR')
    output[name] = text.replace(old, repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')), 1).encode()
    # Journal storage is mutable and the key is private. Neither belongs to the
    # public launcher-copy/hash loop. Validate the exact API-only bind contract;
    # the API recovery loader still checks filesystem metadata and authenticates
    # coverage with the key before opening its listener.
    name = 'runtime/linux-start.py'
    anchor = '        spec = expected.get(PurePosixPath(mount["source"]).name)'
    require(output[name].count(anchor.encode()) == 1, 'STAGED_DERIVE_JOURNAL_MOUNT_ANCHOR')
    branch = '''        journal_mounts = {
            "/var/lib/ido-account-deletion/ID/journal": ("/var/lib/ido-account-deletion/journal", False),
            "/etc/ido-account-deletion/ID/key": ("/run/ido-account-deletion/key", True),
        }
        if mount["source"] in journal_mounts:
            target, readonly = journal_mounts[mount["source"]]
            require(service.get("labels", {}).get("io.ido.mobile-candidate-role") == "api"
                    and service.get("user") == "1000:1000" and service.get("read_only") is True,
                    "START_JOURNAL_SERVICE_INVALID")
            require(mount == {"type": "bind", "source": mount["source"], "target": target,
                    "read_only": readonly, "bind": {"create_host_path": False}}, "START_JOURNAL_MOUNT_INVALID")
            matches = [item for item in container.get("Mounts", []) if item.get("Destination") == target]
            require(len(matches) == 1 and matches[0].get("Type") == "bind"
                    and matches[0].get("Source") == mount["source"] and matches[0].get("RW") is (not readonly),
                    "START_JOURNAL_MOUNT_INSPECT_MISMATCH")
            continue
'''.replace('/ID/', '/' + ID + '/')
    output[name] = output[name].replace(anchor.encode(), (branch + anchor).encode(), 1)
    compile(output[name], name, 'exec')
    template = decode(output[TEMPLATE])
    output[TEMPLATE] = canonical(template)
    template_pin = sha(output[TEMPLATE])
    name = 'runtime/linux-runtime.py'
    require(output[name].count(pins['template'].encode()) == 1, 'STAGED_DERIVE_TEMPLATE_ANCHOR')
    output[name] = output[name].replace(pins['template'].encode(), template_pin.encode(), 1)
    for name, raw in modules.items(): output['runtime/' + name] = raw
    plan = dict(format='ido-launch0149-staged-plan-v1', executionId=ID, operationId=operation,
        authoritySha256=authority, sourceCommit=SOURCE, runtimeDirectory=AFTER, runtimeTemplateSha256=template_pin,
        parentManifestSha256=pins['manifest'], baselineManifestSha256=original['parentManifestSha256'],
        baselineTemplateSha256=original['oldTemplateSha256'], credentialPaths=copy.deepcopy(CREDENTIALS),
        startupTimeoutSeconds=180, maintenanceWindowSeconds=14400,
        externalControlImplemented=False, promotionImplemented=False)
    output[PLAN] = canonical(plan)
    manifest = decode(output[MANIFEST])
    manifest.update(destination=AFTER, parentManifestSha256=pins['manifest'], oldTemplateSha256=pins['template'],
                    newTemplateSha256=template_pin, deploymentReady=False)
    manifest['stagedOwner'] = dict(format='ido-launch0149-staged-runtime-v1', planSha256=sha(output[PLAN]),
        modulePins=copy.deepcopy(module_pins), entry='runtime/staged-runner.py', promotionImplemented=False,
        unitsInstalled=False, stateTransitionExecuted=False, systemdIntegrationVerified=False,
        standaloneActivationEnabled=False, original112FileDeriverChanged=False)
    manifest['files'] = {name: pin(raw) for name, raw in sorted(output.items()) if name != MANIFEST}
    output[MANIFEST] = canonical(manifest)
    require(set(output) == set(files) | {PLAN} | {'runtime/' + name for name in MODULES}, 'STAGED_DERIVE_OUTPUT_MEMBERS')
    after_pins = {'manifest': sha(output[MANIFEST]), 'template': template_pin}
    verify(output, after_pins, AFTER, 116)
    return output


def render_overrides(files, pins):
    """Review artifacts only. A later/unknown drop-in can still override these."""
    manifest, _ = verify(files, pins, AFTER, 116)
    plan = decode(files[PLAN])
    require(manifest['stagedOwner']['planSha256'] == sha(files[PLAN]) and plan['runtimeTemplateSha256'] == pins['template'], 'STAGED_UNIT_PLAN')
    args = pins['manifest'] + ' ' + sha(files[PLAN])
    command = '/usr/bin/python3 -I -B ' + AFTER + '/runtime/staged-runner.py'
    main = ('[Unit]\nOnFailure=\nOnFailure=' + RECOVERY + '\n'
        'After=docker.service ' + RECOVERY + ' ido-alipay-signer.service\n'
        'Requires=docker.service ' + RECOVERY + ' ido-alipay-signer.service\n'
        '[Service]\nType=exec\nNotifyAccess=main\nExecStart=\nExecStart=' + command + ' --run-db-only ' + args + '\n'
        'ExecStopPost=\nExecStopPost=' + command + ' --recover-staged ' + args + '\n'
        'Restart=no\nWatchdogSec=300\nTimeoutStartSec=600\nTimeoutStopSec=240\nRuntimeMaxSec=14400\n'
        'KillMode=mixed\nKillSignal=SIGTERM\nSendSIGKILL=yes\nLoadCredential=\nLoadCredentialEncrypted=\n'
        + ''.join('LoadCredentialEncrypted=' + name + ':' + path + '\n' for name, path in CREDENTIALS.items()))
    recovery = ('[Unit]\nOnFailure=\nBefore=' + MAIN + '\nAfter=docker.service\nRequires=docker.service\n'
        '[Service]\nType=oneshot\nExecStart=\nExecStart=' + command + ' --recover-staged ' + args + '\n'
        'ExecStopPost=\nRestart=no\nWatchdogSec=0\nRuntimeMaxSec=0\nTimeoutStartSec=240\nTimeoutStopSec=30\n'
        'LoadCredential=\nLoadCredentialEncrypted=\n')
    return dict(format='ido-launch0149-staged-unit-review-v1',
        files={'/etc/systemd/system/' + unit + '.d/' + OVERRIDE: content.encode()
               for unit, content in ((MAIN, main), (RECOVERY, recovery))},
        prior80And90OverrideOrdering='zz-0149-staged.conf sorts after known 80/90 files; all actual drop-ins still require authentication',
        inheritsAuthenticatedBaseSecurityRequired=True, effectiveConfigurationAuthenticated=False,
        typeExecMeans='process-executed-not-database-or-application-ready',
        startupLogicalDeadlineSeconds=180, watchdogSeconds=300,
        credentialsMaterializedBySystemd=['runtime', 'tls', 'ai'], credentialsReadByDbOwner=['runtime'],
        rootMaintenanceLeaseImplemented=False, stoppedTemplateHandoffImplemented=False,
        servicesChanged=False, unitsInstalled=False, systemdIntegrationVerified=False, deploymentReady=False)


if __name__ == '__main__':
    print(json.dumps(dict(status='staged-derivation-library-only', unitsInstalled=False, servicesChanged=False, deploymentReady=False)))
