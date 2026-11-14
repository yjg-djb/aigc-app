import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import uuid

ROOT=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
WORK=Path('C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/image-flatten-20261114-v1')
OPS=ROOT/'ops/launch-release-20261112'
pin=lambda raw:dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
manifest=json.loads((WORK/'source-copy-manifest.json').read_bytes())
sources={Path(row['destination']).name:{k:row[k] for k in ('bytes','sha256')}
         for group in ('replace','add','verifyExistingOnly') for row in manifest[group]}
for name,expected in sources.items():assert pin((OPS/name).read_bytes())==expected
for name in ('archive-independent-proof.json','flatten-independent-proof.json'):assert not (OPS/name).exists()
out=WORK/('formal-path-'+uuid.uuid4().hex);out.mkdir()
def run(suite):
    name=suite['script'];result=subprocess.run([sys.executable,'-I','-B',str(OPS/name)],cwd=OPS,capture_output=True,timeout=60)
    logs={}
    for suffix,raw in (('stdout.bin',result.stdout),('stderr.bin',result.stderr)):
        target=out/(name+'.'+suffix);target.write_bytes(raw);logs[target.name]=pin(raw)
    count=re.search(rb'Ran (\d+) tests',result.stderr)
    passed=result.returncode==0 and count and int(count[1])==suite['tests'] and b'\nOK\n' in result.stderr.replace(b'\r\n',b'\n')
    return dict(script=name,tests=suite['tests'],exitCode=result.returncode,passed=bool(passed),logs=logs)
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:suites=list(pool.map(run,manifest['tests']))
assert all(row['passed'] for row in suites),suites
assert sum(row['tests'] for row in suites)==100
proofs={}
for name in ('archive-independent-proof.json','flatten-independent-proof.json'):
    source=OPS/name;raw=source.read_bytes();proofs[name]=pin(raw)
    value=json.loads(raw);assert value['status']=='passed'
    target=out/name;assert not target.exists() and source.resolve().parent==OPS.resolve()
    source.rename(target);assert target.read_bytes()==raw
before={p.resolve() for p in OPS.glob('local-roundtrip-stage15-*')}
result=subprocess.run([sys.executable,'-I','-B',str(OPS/'run_local_flatten.py'),'--prepare-only'],cwd=OPS,capture_output=True,timeout=60)
for suffix,raw in (('stdout.bin',result.stdout),('stderr.bin',result.stderr)):(out/('prepare-'+suffix)).write_bytes(raw)
assert result.returncode==0
created={p.resolve() for p in OPS.glob('local-roundtrip-stage15-*')}-before
assert len(created)==1;source=created.pop()
assert source.parent==OPS.resolve() and not source.is_symlink()
prepared=json.loads((source/'evidence.json').read_bytes())
assert prepared['status']=='local-fixed-runner-prepared-not-roundtrip' and prepared['sourcePinsStable']
assert not prepared['archiveSaved'] and not prepared['imageLoaded'] and prepared['containersCreated']==0
assert not prepared['cleanupErrors']
destination=out/'prepare-artifacts';assert not destination.exists();source.rename(destination)
for name,expected in sources.items():assert pin((OPS/name).read_bytes())==expected
artifacts={p.relative_to(out).as_posix():pin(p.read_bytes()) for p in out.rglob('*') if p.is_file()}
report=dict(status='formal-path-flatten-tests-and-prepare-passed',tests=100,suites=suites,
    sourcePins=sources,independentProofs=proofs,prepareOnlyPassed=True,
    formalRunnerFullRoundtripExecuted=False,formalPreparationDockerReadOnly=True,
    formalSourceFilesUnchanged=True,serverExecuted=False,deploymentReady=False,attachments=artifacts)
(out/'evidence.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
print(json.dumps(dict(status=report['status'],tests=100,path=str(out),evidence=pin((out/'evidence.json').read_bytes()))))
