"""Read-only input preparation from the actual formal ops directory.

Does not generate a runtime tree, invoke Docker or use test repository override.
Python file mutations are blocked during the formal helper invocation.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
OPS = ROOT/'ops/launch-release-20261112'
PINS = {
    'staged-owner.py': '25e1ba0ec442263956fa7a305f443041756eb2e738ec409d369e1420bee1b9f9',
    'staged-runner.py': '17fc6629f80d432b144c82df52aca231557d72e9dc1e0e71e8f2f6c6b99a7137',
    'staged-runtime-derive.py': '45ba97b377da851a1b8d68a33a95d8fef15bb85f39f6d93f0e8537d6a5f6dcc1',
    'staged-protocol.py': '0497314c1b65606e73f3efd34113b46b479541574ac7626f4418680271450539',
    'staged-test-fixture.py': 'ccec860208a8b0c657cea3e5115871bb6fe789a531bb645a0896a30c7419645a',
}
os.environ.pop('IDO_STAGED_TEST_REPOSITORY', None)
for name, expected in PINS.items():
    assert hashlib.sha256((OPS/name).read_bytes()).hexdigest() == expected

events = []
mutations = 0
LEDGER_PROGRAM = ("import {aiExperienceReleaseMigrations as x} from './server/candidates/ai-experience-release-migrations.ts';"
    " console.log(JSON.stringify(x.map(({id,checksum})=>({id,checksum}))));")
LEDGER_ARGV = ['node', '--input-type=module', '-e', LEDGER_PROGRAM]
def audit(event, args):
    global mutations
    if event == 'open':
        mode, flags = args[1:3]
        writing = (isinstance(mode, str) and any(x in mode for x in 'wax+'))
        writing = writing or (isinstance(flags, int) and bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)))
        if writing:
            mutations += 1
            raise AssertionError('FORMAL_PROBE_FILE_MUTATION')
    if event in ('os.mkdir', 'os.remove', 'os.rmdir', 'os.rename', 'os.chmod', 'os.chown', 'os.link', 'os.symlink', 'os.truncate'):
        mutations += 1
        raise AssertionError('FORMAL_PROBE_FILE_MUTATION')
    if event == 'subprocess.Popen':
        executable, argv, cwd, _ = args
        # Windows audits its exact CreateProcess command line, not argv.
        assert sys.platform == 'win32' and executable is None
        assert argv == subprocess.list2cmdline(LEDGER_ARGV)
        assert Path(cwd).resolve() == ROOT.resolve()
        events.append('fixed-node-ledger-export')
sys.addaudithook(audit)
spec = importlib.util.spec_from_file_location('formal_fixture_probe', OPS/'staged-test-fixture.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
assert module.repository(OPS) == ROOT.resolve()
prepared = module.prepare(OPS, operation='2fce23b3-f571-4bbd-812e-c5928a0f6b67')
assert len(prepared['before112']) == 112 and len(prepared['files']) == 116
module.recheck(prepared['sourcePins'])
assert events == ['fixed-node-ledger-export'] and mutations == 0
print(json.dumps(dict(status='formal-path-read-only-preparation-passed',
    formalModules=str(OPS), repositoryOverrideUsed=False,
    baselinePins=prepared['baselinePins'], sourcePins=prepared['sourcePins'],
    derivedPins=prepared['derivedPins'], baselineFiles=110, parentFiles=112, derivedFiles=116,
    pythonMutationAttempts=mutations, childProcesses=events,
    generatedFixtureWritten=False, dockerCalled=False, serverExecuted=False,
    fullStagedSystemdIntegrationVerified=False), sort_keys=True))
