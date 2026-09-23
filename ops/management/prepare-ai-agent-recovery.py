"""Seal the fixed service-only repair; never upload or run remote commands."""
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '.tmp/ai-agent-repair-20260923-v1'


def pin(raw): return dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def main():
    def git(*args): return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, check=True).stdout.decode().strip()
    if git('status', '--porcelain'): raise ValueError('COMMITTED_SOURCE_REQUIRED')
    prepared = json.loads((OUT / 'prepared.json').read_bytes())
    if pin((OUT / 'runtime.tar.gz').read_bytes()) != prepared['runtime']: raise ValueError('RUNTIME_CHANGED')
    image = (ROOT / '.tmp/ai-operations-services-9ef5d6a25/agent-repair-image.tar').read_bytes()
    if pin(image) != {k: prepared['image'][k] for k in ('bytes', 'sha256')}: raise ValueError('IMAGE_CHANGED')
    sources = {name: (ROOT / 'ops/management' / name).read_bytes().replace(b'\r\n', b'\n')
               for name in ('derive-ai-agent-repair.py', 'ai-agent-recovery-host.py')}
    output = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=output, mtime=0) as z:
        with tarfile.open(fileobj=z, mode='w|', format=tarfile.USTAR_FORMAT) as archive:
            for name, raw in sorted(sources.items()):
                info = tarfile.TarInfo(name); info.size = len(raw); info.mode = 0o444
                archive.addfile(info, io.BytesIO(raw))
    support = output.getvalue()
    delivery = {**prepared, 'sourceCommit': git('rev-parse', 'HEAD'), 'support': pin(support),
                'sources': {name: pin(raw) for name, raw in sources.items()}}
    delivery['scope'] = dict(operationId='ai-agent-recovery-20260923-v1', afterManifest=prepared['runtimeManifest'],
        sourceBundleSha256=delivery['support']['sha256'], agentImage=prepared['image']['image'],
        originalEvidenceSha256=pin(canonical(prepared['originalEvidence']))['sha256'],
        windowSeconds=1800, serviceStartAttempts=1, paidCalls=0, migrations=0, databaseRestore=False,
        modelImports=0, mobileBuilds=0, reopenAfterHealth=True, failureCleanup=True)
    template = (ROOT / 'ops/management/ai-agent-recovery-control-template.py').read_text(encoding='utf-8')
    assert template.count('DELIVERY = None') == 1
    controller = template.replace('DELIVERY = None', 'DELIVERY = ' + repr(delivery)).encode()
    compile(controller, 'recovery-control.py', 'exec')
    for name, raw in [('recovery-sources.tar.gz', support), ('recovery-control.py', controller)]:
        with (OUT / name).open('xb') as target: target.write(raw)
    summary = {**delivery, 'controller': pin(controller), 'consentSha256': pin(canonical(delivery['scope']))['sha256']}
    (OUT / 'delivery.json').write_bytes(canonical(summary))
    print(json.dumps({k: v for k, v in summary.items() if k != 'originalEvidence'}))


if __name__ == '__main__': main()
