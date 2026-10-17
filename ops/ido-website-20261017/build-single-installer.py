"""Local-only deterministic assembly of the reviewed single-file installer."""
import base64
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--release-dir', type=Path, required=True, help='Directory containing package-receipt.json and the pinned tar.gz')
parser.add_argument('--output-dir', type=Path, required=True, help='Directory for the single installer and delivery receipt')
parser.add_argument('--plan-template', default='plan.template.json', help='Reviewed plan template beside this script')
parser.add_argument('--plan-output', default='plan.json', help='Plan file written beside this script')
parser.add_argument('--name', default='install-ido-website-20261017-v4', help='Installer basename')
parser.add_argument('--receipt', default='delivery-receipt-v4.json', help='Delivery receipt filename')
args = parser.parse_args()
RELEASE = args.release_dir.resolve(strict=True)
OUT = args.output_dir.resolve()
receipt = json.loads((RELEASE / 'package-receipt.json').read_text())
plan = json.loads((ROOT / args.plan_template).read_text())
plan.update({key: receipt[key] for key in ('releaseId', 'archiveBytes', 'archiveSha256', 'manifestSha256')})
plan['reviewed'] = True
raw_plan = (json.dumps(plan, ensure_ascii=False, sort_keys=True, indent=2) + '\n').encode()
(ROOT / args.plan_output).write_bytes(raw_plan)
source = (ROOT / 'deploy-static.py').read_bytes()
archive = (RELEASE / receipt['archive']).read_bytes()
assert len(archive) == receipt['archiveBytes'] and hashlib.sha256(archive).hexdigest() == receipt['archiveSha256']
payload = {}
for key, raw in [('source', source), ('plan', raw_plan), ('archive', archive)]:
    payload[key] = {'sha256': hashlib.sha256(raw).hexdigest(), 'base64': base64.b64encode(raw).decode()}

wrapper = '''#!/usr/bin/env python3
"""IDO independent /ido/ website. User-run only; no remote SSH or downloads.
Usage: python3 -I -B __NAME__.py install|preflight|rollback
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import socket

PAYLOAD = __PAYLOAD__

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['install', 'preflight', 'rollback'])
    action = parser.parse_args().action
    decoded = {}
    for key, item in PAYLOAD.items():
        raw = base64.b64decode(item['base64'], validate=True)
        if hashlib.sha256(raw).hexdigest() != item['sha256']: raise ValueError('EMBEDDED_HASH_MISMATCH')
        decoded[key] = raw
    if os.name != 'posix' or os.geteuid() != 0 or os.uname().sysname != 'Linux': raise ValueError('LINUX_ROOT_REQUIRED')
    embedded_plan = json.loads(decoded['plan'])
    if socket.gethostname().split('.')[0] != embedded_plan['hostname']: raise ValueError('WRONG_TARGET')
    runtime = {'__name__': 'ido_website_deployment'}
    exec(compile(decoded['source'], '<reviewed-ido-deployment>', 'exec'), runtime)
    stage = Path('/var/lib/ido-website-deploy/uploads') / embedded_plan['releaseId']
    os.umask(0o077)
    runtime['trusted_directory'](Path('/var/lib/ido-website-deploy'), create=True, mode=0o700)
    runtime['trusted_directory'](stage.parent, create=True, mode=0o700)
    runtime['trusted_directory'](stage, create=True, mode=0o700)
    for name, content in [('plan.json', decoded['plan']), ('package.tar.gz', decoded['archive'])]:
        path = stage / name
        if path.exists():
            if runtime['read_file'](path, 50 * 1024 * 1024, True)[0] != content: raise ValueError('UPLOAD_STAGE_CHANGED')
        else: runtime['immutable_write'](path, content, 0o600)
    plan, plan_raw = runtime['load_plan'](stage / 'plan.json')
    if action == 'install': result = runtime['install'](plan, stage / 'package.tar.gz', plan_raw)
    elif action == 'preflight':
        # Read-only checks: no site, release, fragment or nginx change (only the pinned upload stage above).
        runtime['preflight'](plan, stage / 'package.tar.gz')
        result = {'status': 'preflight-passed', 'releaseId': plan['releaseId'], 'siteChanged': False, 'nginxReloaded': False}
    else: result = runtime['rollback'](plan)
    print(json.dumps(result, sort_keys=True))

if __name__ == '__main__':
    try: main()
    except BaseException as error:
        if isinstance(error, SystemExit) and error.code == 0: raise
        code = str(error) if re.fullmatch(r'[A-Z][A-Z0-9_]{1,100}', str(error)) else type(error).__name__
        print(json.dumps({'status': 'refused-or-failed', 'code': code})); raise SystemExit(1)
'''.replace('__NAME__', args.name).replace('__PAYLOAD__', repr(payload))
OUT.mkdir(exist_ok=True)
target = OUT / (args.name + '.py')
target.write_bytes(wrapper.encode())
result = {'file': target.name, 'bytes': target.stat().st_size, 'sha256': hashlib.sha256(target.read_bytes()).hexdigest(),
          'releaseId': receipt['releaseId'], 'archiveSha256': receipt['archiveSha256'], 'installerSourceSha256': payload['source']['sha256'],
          'planSha256': payload['plan']['sha256'], 'deploymentExecuted': False}
(OUT / args.receipt).write_bytes((json.dumps(result, indent=2) + '\n').encode())
print(json.dumps(result))
