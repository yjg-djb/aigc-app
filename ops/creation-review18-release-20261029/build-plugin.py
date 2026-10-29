"""Local only: build the login-service plugin from one commit (a clean `git archive` of
server/identity/keycloak-native) in a disposable Maven/JDK 21 container, run its unit tests and record
.claude-tmp/plugin-<commit>.json {commit, sha256, bytes, unitTests}. The build is byte-reproducible
(project.build.outputTimestamp), so the recorded digest can be rebuilt from the commit at any time.
Usage: build-plugin.py <commit>
"""
import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IMAGE = 'maven:3.9-eclipse-temurin-21'


def main(commit):
    if not re.fullmatch('[a-f0-9]{40}', commit): raise SystemExit('commit must be a full sha')
    work = ROOT / '.claude-tmp' / ('plugin-build-' + commit[:12])
    if work.exists(): shutil.rmtree(work)
    work.mkdir(parents=True)
    archive = subprocess.check_output(['git', 'archive', '--format=tar', commit, 'server/identity/keycloak-native'], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar: tar.extractall(work, filter='data')
    source = work / 'server/identity/keycloak-native'
    out = work / 'out'; out.mkdir()
    script = ('cp -r /src /build && cd /build && mvn -q -B -o package > /out/build.log 2>&1; code=$?; '
              'cat target/surefire-reports/*.txt > /out/tests.txt 2>/dev/null; cp target/*.jar /out/ 2>/dev/null; exit $code')
    subprocess.run(['docker', 'run', '--rm', '-v', 'ido-maven-cache:/root/.m2', '-v', f'{source}:/src:ro', '-v', f'{out}:/out', IMAGE, 'sh', '-c', script],
                   check=True, env={'MSYS_NO_PATHCONV': '1', **__import__('os').environ})
    tests = (out / 'tests.txt').read_text(encoding='utf-8')
    match = re.search(r'Tests run: (\d+), Failures: 0, Errors: 0, Skipped: 0', tests)
    jar = (out / 'ido-native-auth-0.1.0-SNAPSHOT.jar').read_bytes()
    if not match or jar[:4] != b'PK\x03\x04': raise SystemExit('plugin build or tests failed')
    record = dict(commit=commit, sha256=hashlib.sha256(jar).hexdigest(), bytes=len(jar), unitTests=int(match.group(1)), image=IMAGE)
    (ROOT / '.claude-tmp' / f'plugin-{commit}.jar').write_bytes(jar)
    (ROOT / '.claude-tmp' / f'plugin-{commit}.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(record))


if __name__ == '__main__':
    main(sys.argv[1])
