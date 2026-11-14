"""Generate local test inputs from pinned baseline bytes, never from old lab output.

Only test entry points use this module. No Docker calls, credentials or production
authorization. Preparation is read-only; write_tree needs an already exclusive
empty run directory. The caller retains all evidence and owns resource cleanup.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid


def require(ok, code):
    if ok is not True: raise ValueError(code)


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


def pin(path):
    raw = path.read_bytes()
    return dict(path=str(path), bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())


def repository(modules):
    # This override only selects local test source before a pre-commit copy is
    # placed under ops/. Neither the runtime nor its runner consumes this value.
    selected = os.environ.get('IDO_STAGED_TEST_REPOSITORY')
    root = Path(selected) if selected else Path(modules).resolve().parents[1]
    require(root.is_absolute() and root.is_dir() and not root.is_symlink(), 'STAGED_FIXTURE_REPOSITORY')
    root = root.resolve(strict=True)
    require(not str(root).startswith(('\\\\', '//')), 'STAGED_FIXTURE_LOCAL_REPOSITORY_REQUIRED')
    return root


def prepare(modules, *, operation=None):
    """Validate every required source before any test artifact is created."""
    modules = Path(modules).resolve(strict=True)
    root = repository(modules)
    ops = root / 'ops/launch-release-20261112'
    baseline = root / '.tmp/creation-display-release-20261111-v1/runtime'
    require(baseline.is_dir() and not baseline.is_symlink()
            and (baseline/'ai-deployment-manifest.json').is_file(), 'STAGED_FIXTURE_BASELINE_REQUIRED')
    sources = {
        'existingOps/runtime-derive.py': ops/'runtime-derive.py',
        'existingOps/journal-control.mjs': ops/'journal-control.mjs',
        'ledgerSource/ai-experience-release-migrations.ts': root/'server/candidates/ai-experience-release-migrations.ts',
    }
    for name in ('staged-test-fixture.py', 'staged-runtime-derive.py', 'staged-owner.py',
                 'staged-protocol.py', 'staged-runner.py', 'test_staged_owner_linux.py'):
        sources['testModules/' + name] = modules / name
    require(all(path.is_file() and not path.is_symlink() for path in sources.values()), 'STAGED_FIXTURE_SOURCE_REQUIRED')
    source_pins = {name: pin(path) for name, path in sources.items()}
    base = load('local_fixture_original_derive', ops/'runtime-derive.py')
    staged = load('local_fixture_staged_derive', modules/'staged-runtime-derive.py')
    original = base.read_runtime(baseline, base.LOCAL_PINS)
    require(len(original) == 110, 'STAGED_FIXTURE_BASELINE_MEMBERS')
    program = ("import {aiExperienceReleaseMigrations as x} from './server/candidates/ai-experience-release-migrations.ts';"
               " console.log(JSON.stringify(x.map(({id,checksum})=>({id,checksum}))));")
    result = subprocess.run(['node', '--input-type=module', '-e', program], cwd=root,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    require(result.returncode == 0 and 0 < len(result.stdout) <= 131072, 'STAGED_FIXTURE_LEDGER_EXPORT')
    ledger = base.capture_ledger(base.decode(result.stdout))
    before = base.derive_runtime(original, base.LOCAL_PINS, source_commit=staged.SOURCE,
        api_image='sha256:' + 'a'*64, agent_image='sha256:' + 'b'*64, ledger=ledger)
    pins = base.runtime_pins(before)
    module_bytes = {name: (modules/name).read_bytes() for name in staged.MODULES}
    module_pins = {name: staged.pin(raw) for name, raw in module_bytes.items()}
    options = dict(authority='c'*64, operation=str(uuid.uuid4()) if operation is None else operation)
    files = staged.derive(before, pins, module_bytes, module_pins, **options)
    require(len(files) == 116, 'STAGED_FIXTURE_DERIVED_MEMBERS')
    require(base.read_runtime(baseline, base.LOCAL_PINS) == original, 'STAGED_FIXTURE_BASELINE_CHANGED')
    recheck(source_pins)
    return dict(files=files, before112=before, pins112=pins, moduleBytes=module_bytes, modulePins=module_pins,
        options=options, root=root, baseline=baseline, baselinePins=dict(base.LOCAL_PINS),
        sourcePins=source_pins, derivedPins=base.runtime_pins(files))


def recheck(source_pins):
    for expected in source_pins.values():
        require(pin(Path(expected['path'])) == expected, 'STAGED_FIXTURE_SOURCE_CHANGED')


def write_tree(prepared, run):
    """Only create new files below this run's empty, resolved directory."""
    run = Path(run)
    require(run.is_absolute() and run.is_dir() and not run.is_symlink()
            and run.resolve(strict=True) == run and not any(run.iterdir()), 'STAGED_FIXTURE_EXCLUSIVE_RUN')
    recheck(prepared['sourcePins'])
    tree = run/'runtime-input'
    tree.mkdir(exist_ok=False)
    for name, raw in prepared['files'].items():
        require(type(name) is str and not name.startswith('/') and '\\' not in name
                and all(part not in ('', '.', '..') for part in name.split('/')), 'STAGED_FIXTURE_FILE_PATH')
        target = tree/name
        require(target.resolve().is_relative_to(tree.resolve()), 'STAGED_FIXTURE_FILE_PATH')
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as stream: stream.write(raw)
    evidence = dict(format='ido-staged-generated-local-fixture-v1', sourcePins=prepared['sourcePins'],
        baselineDirectory=str(prepared['baseline']), baselinePins=prepared['baselinePins'],
        parent112Pins=prepared['pins112'], derivedPins=prepared['derivedPins'],
        generatedFiles=116, imageIdsSynthetic=True, productionEvidence=False,
        priorGeneratedDirectoryRead=False, generatedDirectory=str(tree))
    with (run/'fixture-generation.json').open('x', encoding='utf8') as stream:
        json.dump(evidence, stream, indent=2); stream.write('\n')
    return tree


if __name__ == '__main__':
    raise SystemExit('Test helper only; use test_staged_owner_linux.py --local')
