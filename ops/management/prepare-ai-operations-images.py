"""Prepare offline server-only Docker contexts from one committed source revision.

No Docker build, network, upload, DB writes or installation-package build. The
caller must inspect the contexts and run the service builds explicitly.
"""
import hashlib
import argparse
import io
import json
from pathlib import Path
import subprocess
import tarfile

SOURCE = '1add9f39623040ee584253603476624e3a4c8769'
BASES = {
    'api': ('ido-designer-api:43664e10fa87', 'sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55'),
    'agent': ('ido-flow-agent-repair:f45d', 'sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84'),
}
ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / '.tmp' / ('ai-operations-services-' + SOURCE[:9])


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def run(args):
    return subprocess.run(args, cwd=ROOT, capture_output=True, check=True, timeout=30).stdout


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', default='HEAD')
    parser.add_argument('--service', choices=('api', 'agent', 'both'), default='both')
    args = parser.parse_args()
    global SOURCE, OUTPUT
    SOURCE = run(['git', 'rev-parse', '--verify', args.source + '^{commit}']).decode().strip()
    OUTPUT = ROOT / '.tmp' / ('ai-operations-services-' + SOURCE[:9])
    selected = tuple(BASES) if args.service == 'both' else (args.service,)
    for service in selected:
        image, expected = BASES[service]
        if run(['docker', 'image', 'inspect', image, '--format', '{{.Id}}']).decode().strip() != expected:
            raise ValueError('BASE_IMAGE_CHANGED')
    raw = run(['git', 'archive', '--format=tar', SOURCE, 'server', 'ido-ai-engine/backend/app'])
    sources = {'api': {}, 'agent': {}}
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:') as archive:
        for member in archive:
            if member.isdir():
                continue
            if not member.isfile() or '..' in Path(member.name).parts or '\\' in member.name:
                raise ValueError('SOURCE_ENTRY_INVALID')
            service = 'api' if member.name.startswith('server/') else 'agent'
            name = member.name if service == 'api' else member.name.removeprefix('ido-ai-engine/backend/')
            if not name.startswith('server/' if service == 'api' else 'app/'):
                raise ValueError('SOURCE_SCOPE_INVALID')
            sources[service][name] = archive.extractfile(member).read()
    OUTPUT.mkdir(parents=True, exist_ok=False)
    contexts = {}
    for service in selected:
        files = sources[service]
        if service == 'agent' and not {'app/runtime.py', 'app/agents/try_on.py',
            'app/schemas/try_on_review.py', 'app/presentation/diagnostics.py',
            'app/skills/apparel_composition.py'}.issubset(files):
            raise ValueError('DEPLOYED_AGENT_RUNTIME_SOURCE_REQUIRED')
        context = OUTPUT / service
        manifest = {'sourceCommit': SOURCE, 'baseImage': BASES[service][1], 'files': [
            {'path': name, 'bytes': len(data), 'sha256': sha(data)} for name, data in sorted(files.items())]}
        manifest_bytes = encode(manifest)
        for name, data in files.items():
            path = context / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        (context / 'ai-operations-source.json').write_bytes(manifest_bytes)
        tree = 'server' if service == 'api' else 'app'
        verify = 'verify-ai-operations-image.mjs' if service == 'api' else 'verify-ai-operations-image.py'
        verifier = API_VERIFY if service == 'api' else AGENT_VERIFY
        (context / verify).write_text(verifier, encoding='utf-8', newline='\n')
        verify_cmd = 'node /app/' + verify if service == 'api' else 'python -B /app/' + verify
        dockerfile = '\n'.join([
            'FROM ' + BASES[service][0], 'USER root', 'RUN rm -rf /app/' + tree,
            'COPY --chown=1000:1000 ' + tree + ' /app/' + tree,
            'COPY --chown=1000:1000 ai-operations-source.json ' + verify + ' /app/',
            'LABEL org.opencontainers.image.revision="' + SOURCE + '" io.ido.ai-operations.base="' + BASES[service][1]
            + '" io.ido.ai-operations.source-manifest="' + sha(manifest_bytes) + '"',
            'WORKDIR /app', 'ENV AI_OPERATIONS_ENABLED=false',
            *(['ENV APP_RELEASE_SHA=' + SOURCE + ' APP_SCHEMA_VERSION=0138_designer_order_intents'] if service == 'api' else []),
            'USER 1000:1000', 'RUN ' + verify_cmd, '',
        ])
        (context / 'Dockerfile').write_text(dockerfile, encoding='utf-8', newline='\n')
        contexts[service] = {'baseImage': BASES[service][1], 'sourceManifestSha256': sha(manifest_bytes),
                             'dockerfileSha256': sha(dockerfile.encode()), 'files': len(files)}
    result = {'sourceCommit': SOURCE, 'contexts': contexts, 'built': False, 'uploaded': False, 'deployed': False,
              'installationPackages': 0, 'paidCalls': 0}
    (OUTPUT / 'prepared.json').write_bytes(encode(result))
    print(json.dumps(result))


API_VERIFY = r'''import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const m=JSON.parse(await readFile('/app/ai-operations-source.json'));
for(const f of m.files){const b=await readFile('/app/'+f.path);if(b.length!==f.bytes||createHash('sha256').update(b).digest('hex')!==f.sha256)throw Error('SOURCE_MISMATCH');}
const found=[];async function walk(p){for(const n of await readdir('/app/'+p)){const q=p+'/'+n,s=await lstat('/app/'+q);if(s.isSymbolicLink())throw Error('SOURCE_LINK');if(s.isDirectory())await walk(q);else found.push(q);}}
await walk('server');if(JSON.stringify(found.sort())!==JSON.stringify(m.files.map(f=>f.path).sort()))throw Error('SOURCE_SET_MISMATCH');
const {aiOperationsChecksum}=await import('./server/storage/postgres/ai-operations-schema.ts');
await import('./server/candidates/ai-operations-maintenance.ts');
await import('./server/candidates/agent-app-experience-entry.mjs');
console.log(JSON.stringify({sourceCommit:m.sourceCommit,verified:m.files.length,operationsSchemaSha256:aiOperationsChecksum,online:false}));
'''

AGENT_VERIFY = r'''import ast,hashlib,json,sys
from pathlib import Path
root=Path('/app');m=json.loads((root/'ai-operations-source.json').read_bytes())
found=set()
for path in (root/'app').rglob('*'):
    if path.is_symlink():raise ValueError('SOURCE_LINK')
    if path.is_file():found.add(path.relative_to(root).as_posix())
if found!={f['path'] for f in m['files']}:raise ValueError('SOURCE_SET_MISMATCH')
for f in m['files']:
    raw=(root/f['path']).read_bytes()
    if len(raw)!=f['bytes'] or hashlib.sha256(raw).hexdigest()!=f['sha256']:raise ValueError('SOURCE_MISMATCH')
    if f['path'].endswith('.py'):ast.parse(raw,filename=f['path'])
# The image's launcher imports app.runtime; AST/file-count checks alone missed
# deletion of the deployed runtime and try-on dependencies in the first delivery.
sys.path.insert(0,str(root))
from app.runtime import create_runtime_app
from app.agents import try_on
from app.presentation import diagnostics
from app.schemas import try_on_review
from app.skills import apparel_composition
if not callable(create_runtime_app):raise ValueError('RUNTIME_FACTORY_REQUIRED')
print(json.dumps({'sourceCommit':m['sourceCommit'],'verified':len(found),'online':False}))
'''

if __name__ == '__main__':
    main()
