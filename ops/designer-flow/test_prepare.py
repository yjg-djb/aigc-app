"""Offline tests: source packaging, tamper rejection and historical inventory."""
import hashlib
import importlib.util
import io
import json
import tarfile
from pathlib import Path

import pytest

HERE = Path(__file__).parent


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), HERE / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


prepare = module('prepare')
builder = module('offline-build')
agent = module('verify-agent')


def fixture_files():
    changed = []
    for role, names in prepare.REQUIRED.items():
        for name in sorted(names):
            path = name if role == 'api' else 'ido-ai-engine/backend/' + name
            changed.append((role, name, path))

    def blob(path):
        if path.startswith('ops/designer-flow/'):
            return (HERE / Path(path).name).read_bytes()
        return b'const value = 1;\n' if path.startswith('server/') else b'value = 1\n'

    return prepare.package('a' * 40, changed, blob)


def write_files(root, files):
    for name, raw in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)


def test_sealed_archive_is_deterministic_and_leaves_runtime_unobserved(tmp_path):
    files = fixture_files()
    data = prepare.archive_bytes(files)
    assert data == prepare.archive_bytes(dict(reversed(list(files.items()))))
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        assert all(item.isfile() and item.mode == 0o444 for item in archive.getmembers())
        assert set(archive.getnames()) == set(files)
    write_files(tmp_path, files)
    delivery = builder.verify_delivery(tmp_path, hashlib.sha256(files['delivery.json']).hexdigest())
    assert delivery['runtime']['parentManifest'] == 'not-yet-observed'
    assert delivery['schema']['operation'] == 'explicit-separate-command'
    assert not delivery['schema']['installed']
    assert not any('ai-operations-source.json' in name or 'display-repair-source.json' in name for name in files)
    assert 'schema-operation.mjs' not in files['api/Dockerfile'].decode().split('RUN ', 1)[1].splitlines()[0]


@pytest.mark.parametrize('raw', [b'D\0server/a.ts\0', b'R100\0server/a.ts\0',
                                b'M\0server/../credential.ts\0', b'A\0server/link.pem\0'])
def test_deleted_renamed_unsafe_or_non_source_paths_refused(raw):
    with pytest.raises(ValueError):
        prepare.selected_paths(raw)


def test_payload_and_delivery_tamper_refused_before_docker(tmp_path, monkeypatch):
    files = fixture_files()
    write_files(tmp_path, files)
    expected = hashlib.sha256(files['delivery.json']).hexdigest()
    monkeypatch.setattr(builder, 'command', lambda *a, **kw: pytest.fail('Docker must not run'))
    (tmp_path / 'api/server/candidates/agent-app-runtime.ts').write_text('changed')
    with pytest.raises(ValueError, match='DELIVERY_FILE_CHANGED'):
        builder.verify_delivery(tmp_path, expected)
    with pytest.raises(ValueError, match='DELIVERY_PIN_MISMATCH'):
        builder.verify_delivery(tmp_path, '0' * 64)


def test_required_source_missing_refused():
    with pytest.raises(ValueError, match='INCOMPLETE_SOURCE'):
        prepare.package('a' * 40, [], lambda path: b'x')


def test_agent_inventory_merges_previous_overlay_and_rejects_changed_bytes(tmp_path):
    original = {'app/unchanged.py': b'x = 1\n', 'app/older.py': b'x = 2\n'}
    previous = {'app/older.py': b'x = 3\n'}
    new = {'app/new.py': b'x = 4\n'}
    write_files(tmp_path, original | previous | new)
    (tmp_path / 'ai-operations-source.json').write_text(json.dumps({'files': [
        {'path': name, **prepare.pin(raw)} for name, raw in original.items()]}))
    (tmp_path / 'display-repair-source.json').write_text(json.dumps({'patches': {
        name: prepare.pin(raw) for name, raw in previous.items()}}))
    (tmp_path / 'designer-flow-source.json').write_text(json.dumps({
        'format': 'ido-designer-flow-overlay-v1', 'role': 'agent', 'sourceCommit': 'a' * 40,
        'baseImage': prepare.BASES['agent'], 'patches': {name: prepare.pin(raw) for name, raw in new.items()}}))
    assert agent.verify(tmp_path)[1] == 3
    (tmp_path / 'app/older.py').write_bytes(original['app/older.py'])
    with pytest.raises(ValueError, match='IMAGE_SOURCE_BYTES'):
        agent.verify(tmp_path)


def test_full_commit_required_before_git(monkeypatch):
    monkeypatch.setattr(prepare.subprocess, 'run', lambda *a, **kw: pytest.fail('Git must not run'))
    with pytest.raises(ValueError, match='FULL_SOURCE_COMMIT_REQUIRED'):
        prepare.prepare('HEAD')
