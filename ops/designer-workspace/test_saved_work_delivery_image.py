"""Run the packaged API verifier against an exact local source overlay, without a service."""
import json
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / '.tmp/saved-work-api-source-rehearsal-20261002'


def run():
    return subprocess.run(['node', str(FIXTURE/'verify-local.mjs')], capture_output=True,
                          timeout=30, check=False, cwd=ROOT)


def test_full_523_file_inventory_and_real_imports():
    result=run()
    assert result.returncode==0, result.stderr.decode()
    proof=json.loads(result.stdout)
    assert proof['files']==523 and proof['savedWorkOperatorVerified'] is True
    assert proof['sourceCommit']=='e382c2f7df88f05ac2df09741f7b5e6f9d98eccb'
    assert proof['savedWorkSchemaChecksum']=='56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'
    assert proof['runtimeStarted'] is False and proof['databaseWrites']==proof['paidCalls']==0


@pytest.mark.parametrize('path,code',[
    ('server/storage/postgres/ai-private-result-repository.ts','IMAGE_SOURCE_BYTES'),
    ('server/storage/postgres/saved-work-retention-schema.ts','IMAGE_SOURCE_BYTES'),
    ('ops/designer-workspace/saved-work-schema-operation.mjs','SAVED_WORK_OPERATOR_BYTES')])
def test_corrupt_reader_schema_or_operator_never_produces_success(path,code):
    target=FIXTURE/path; original=target.read_bytes()
    try:
        target.write_bytes(bytes([original[0]^1])+original[1:])
        result=run()
        assert result.returncode!=0 and not result.stdout and code.encode() in result.stderr
    finally:target.write_bytes(original)


def test_missing_new_schema_never_falls_back_to_parent_success():
    target=FIXTURE/'server/storage/postgres/saved-work-retention-schema.ts'
    saved=target.with_suffix('.held')
    target.rename(saved)
    try:
        result=run()
        assert result.returncode!=0 and not result.stdout and b'IMAGE_SOURCE_SET' in result.stderr
    finally:saved.rename(target)


def test_unexpected_server_source_rejected():
    target=FIXTURE/'server/UNEXPECTED_SOURCE.txt'
    with target.open('xb') as stream:stream.write(b'not in delivery')
    try:
        result=run()
        assert result.returncode!=0 and not result.stdout and b'IMAGE_SOURCE_SET' in result.stderr
    finally:target.unlink()


def test_correct_files_with_wrong_source_revision_rejected():
    target=FIXTURE/'designer-flow-source.json';original=target.read_bytes()
    data=json.loads(original);data['sourceCommit']='0'*40
    try:
        target.write_bytes(json.dumps(data).encode())
        result=run()
        assert result.returncode!=0 and not result.stdout and b'SAVED_WORK_SCHEMA_IMPORT' in result.stderr
    finally:target.write_bytes(original)
