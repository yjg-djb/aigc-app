"""Pure purchase runtime derivation; no file writes, service start or admission.

Caller must authenticate the image-build receipt and pin its exact bytes before
calling. This validates that receipt, not a live Docker image. Host switch must
reverify the image, schema, original backup/window and released database volumes.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath
import re

BEFORE = '/srv/ido-mobile-candidate-v1/creation-repair-20261004-v1'
AFTER = '/srv/ido-mobile-candidate-v1/purchase-20261006-v1'
ID = '34bcd68236c945dcaa6c181b1d505867'
PARENT = '6a8197ee5ffe86b9a425dbceee22da1bc205086dca739f948fb1c2906245f817'
TEMPLATE = '4cb1d0412351e957b7b6c5735eeb6d830d7c750271e98925fd000d8991f58f17'
PARENT_IMAGE = 'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43'
SOURCE = 'e1d172f4d0064e7468474736eb252d4fecefee3f32119b4f405a8bd69cc53d4a'
INPUTS = '05be2ee1eaeff6a44cf47e9aef70acd6235cf29f3283108889099ac30ef69c95'
IMAGE_MANIFEST = '6ff6b56772e7f9b99777c06d147bea4c4e9b1d9cd31a68ffc475d6455dc61769'
WEB = '7de8f12a0ca292dffe9b1ef1e3f86982788ee4b141d67206e4fd12f6e46538f4'


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def pin(raw):
    return dict(bytes=len(raw), sha256=sha(raw))


def safe_name(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name
            and '..' not in path.parts and '\\' not in name and ':' not in name, 'RUNTIME_PATH')


def receipt_image(raw, expected_sha):
    require(isinstance(expected_sha, str) and re.fullmatch('[a-f0-9]{64}', expected_sha) is not None
            and sha(raw) == expected_sha, 'BUILD_RECEIPT_PIN')
    receipt = json.loads(raw)
    image = receipt.get('image')
    require(isinstance(image, str) and re.fullmatch('sha256:[a-f0-9]{64}', image) is not None
            and image != PARENT_IMAGE, 'PURCHASE_IMAGE_REQUIRED')
    expected = dict(status='purchase-image-built-not-deployed', image=image, parentImage=PARENT_IMAGE,
        inputSha256=INPUTS, imagesBuilt=1, mobileBuilds=0, deploymentReady=False,
        proof=dict(status='purchase-image-source-verified', roles=['api', 'purchase-maintenance'],
            serverFiles=536, maintenanceFiles=12, manifestSha256=IMAGE_MANIFEST,
            sourceManifestSha256=SOURCE, databaseWrites=0, servicesStarted=0, imagesBuilt=0, mobileBuilds=0))
    # Canonical bytes distinguish bool from integer and reject unknown fields.
    require(canonical(receipt) == canonical(expected), 'BUILD_RECEIPT_SCOPE')
    return image


def replace_literal(text, node, replacement):
    literal = ast.get_source_segment(text, node)
    require(literal is not None and text.count(literal) == 1, 'RUNTIME_LITERAL_AMBIGUOUS')
    return text.replace(literal, repr(replacement))


def derive(read, web_read, receipt_raw, receipt_sha256):
    image = receipt_image(receipt_raw, receipt_sha256)
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'CURRENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == TEMPLATE and len(parent['files']) == 89,
            'CURRENT_RUNTIME_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe_name(name)
        content = read(name)
        require(pin(content) == expected, 'CURRENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['runtime/linux-runtime-template.json']) == TEMPLATE, 'CURRENT_TEMPLATE_CHANGED')

    web_raw = web_read('management-web-manifest.json')
    require(sha(web_raw) == WEB, 'PURCHASE_WEB_MANIFEST_CHANGED')
    web_manifest = json.loads(web_raw)
    require(web_manifest['format'] == 'ido-purchase-management-web-v1'
            and web_manifest['sourceManifestSha256'] == SOURCE and len(web_manifest['files']) == 40,
            'PURCHASE_WEB_SCOPE')
    web = {'management-web-manifest.json': web_raw}
    for row in web_manifest['files']:
        name = row['path']
        safe_name(name)
        require(name not in web, 'PURCHASE_WEB_DUPLICATE')
        content = web_read(name)
        require(pin(content) == {k: row[k] for k in ('bytes', 'sha256')}, 'PURCHASE_WEB_CHANGED')
        web[name] = content
    # The purchase export is provenance, whereas the existing edge consumes
    # the management serving contract. Bind both without changing asset bytes.
    require(web_manifest.get('basePath') == '/manage/'
            and web_manifest.get('environment', {}).get('VITE_APP_RUNTIME_MODE') == 'staging'
            and web_manifest.get('sourceManifestSha256') == SOURCE,
            'PURCHASE_WEB_CONTRACT_CHANGED')
    served_web = copy.deepcopy(web_manifest)
    served_web.update(format='ido-management-web-v1', origin='https://staging.fcztcx.com')
    web['management-web-manifest.json'] = canonical(served_web)
    served_web_sha = sha(web['management-web-manifest.json'])
    files = {name: content.replace(BEFORE.encode(), AFTER.encode())
             for name, content in current.items() if not name.startswith('management-web/')}
    files.update({'management-web/' + name: content for name, content in web.items()})
    edge_name = 'release/' + ID + '/remote-edge.mjs'
    previous_web_sha = sha(current['management-web/management-web-manifest.json'])
    require(files[edge_name].count(previous_web_sha.encode()) == 1, 'EDGE_WEB_PIN_AMBIGUOUS')
    files[edge_name] = files[edge_name].replace(previous_web_sha.encode(), served_web_sha.encode())

    name = 'runtime/linux-release.py'
    text = files[name].decode()
    nodes = [node for node in ast.walk(ast.parse(text)) if isinstance(node, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in node.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) ==
            ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'RELEASE_ROOT_CHANGED')
    files[name] = replace_literal(text, nodes[0].value,
        ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')).encode()

    # The existing start validator pins every mounted web byte independently of
    # the deployment manifest. Update its literal too; never disable the check.
    name = 'runtime/linux-start.py'
    text = files[name].decode()
    previous_web = {n.removeprefix('management-web/'): pin(b) for n, b in current.items()
                    if n.startswith('management-web/')}
    nodes = []
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, ast.Dict):
            try:
                if ast.literal_eval(node) == previous_web:
                    nodes.append(node)
            except (ValueError, TypeError):
                continue
    require(len(nodes) == 1, 'MOUNTED_WEB_PINS_CHANGED')
    files[name] = replace_literal(text, nodes[0], {n: pin(b) for n, b in sorted(web.items())}).encode()

    template_name = 'runtime/linux-runtime-template.json'
    template = json.loads(files[template_name])
    original = copy.deepcopy(template)
    require(template['compose']['services']['api']['image'] == PARENT_IMAGE, 'API_PARENT_CHANGED')
    template['compose']['services']['api']['image'] = image
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = PARENT_IMAGE
    require(restored == original, 'UNEXPECTED_RUNTIME_CHANGE')
    for launcher in template['launchers']:
        if launcher['name'] == 'remote-edge.mjs':
            require(pin(current[edge_name]) == {k: launcher[k] for k in ('bytes', 'sha256')},
                    'EDGE_LAUNCHER_CHANGED')
            launcher.update(pin(files[edge_name]))
        require(pin(files['release/' + ID + '/' + launcher['name']]) ==
                {k: launcher[k] for k in ('bytes', 'sha256')}, 'LAUNCHER_CHANGED')
    files[template_name] = canonical(template)
    new_template = sha(files[template_name])
    require(files['runtime/linux-runtime.py'].count(TEMPLATE.encode()) == 1, 'TEMPLATE_BINDING_CHANGED')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(TEMPLATE.encode(), new_template.encode())
    require(all(BEFORE.encode() not in b for n, b in files.items() if not n.startswith('management-web/')),
            'STALE_RUNTIME_ROOT')
    for name, content in files.items():
        if name.endswith('.py'):
            compile(content, name, 'exec')

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=TEMPLATE,
                    newTemplateSha256=new_template, deploymentReady=False)
    # Preserve inherited metadata as history; purchaseDelivery is the current
    # composite source binding (there is no single source commit for this image).
    manifest['purchaseDelivery'] = dict(sourceManifestSha256=SOURCE, imageManifestSha256=IMAGE_MANIFEST,
        imageInputsSha256=INPUTS, buildReceiptSha256=receipt_sha256,
        images={role: spec['image'] for role, spec in template['compose']['services'].items()},
        updatedRoles=['api'], managementWebManifestSha256=WEB,
        servedManagementWebManifestSha256=served_web_sha,
        requiredSchemaChecks=['database_schema_0138', 'saved_work_retention', 'saved_work_purchase',
                              'designer_cart', 'designer_order_invalidation'],
        schemaInstalled=False, admissionOpened=False, serviceSwitchPerformed=False,
        businessFlowsTested=False, deploymentReady=False, mobileBuilds=0,
        retainSchemaOnRollback=True, automaticDatabaseRestore=False)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    return files
