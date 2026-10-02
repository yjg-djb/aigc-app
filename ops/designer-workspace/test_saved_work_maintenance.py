"""Linux file guards and credential stdin boundary, with synthetic subprocesses."""
import importlib.util
import json
import os
import subprocess
import sys
import types
from pathlib import Path

import pytest

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
if sys.platform != 'linux':
    raise RuntimeError('RUN_MAINTENANCE_TRANSPORT_TESTS_IN_ISOLATED_LINUX')


@pytest.fixture
def harness(tmp_path,monkeypatch):
    spec=importlib.util.spec_from_file_location('maintenance',HERE/'saved-work-maintenance.py')
    m=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    reader=tmp_path/'linux-credentials.py'
    reader.write_bytes((ROOT/'.tmp/workspace-draft-race-live-20261002/host-runtime/runtime/linux-credentials.py').read_bytes())
    reader.chmod(0o444)
    cipher=tmp_path/'runtime.cred'
    cipher.write_bytes(b'encrypted synthetic runtime')
    cipher.chmod(0o400)
    m.READER,m.CIPHER=reader,cipher
    names=['CANDIDATE_APP_DB_PASSWORD','CANDIDATE_IDENTITY_DB_PASSWORD','CANDIDATE_A_PASSWORD','CANDIDATE_B_PASSWORD']
    secrets={name:str(i+1)*64 for i,name in enumerate(names)}
    raw=json.dumps({'format':'ido-linux-runtime-credentials-v1','executionId':m.ID,'secrets':secrets}).encode()
    calls=[]
    def run(args,**kwargs):
        assert kwargs['env']==m.ENV and kwargs['check'] is False
        assert all(value not in repr(args) for value in secrets.values())
        calls.append((args,bytes(kwargs['input'])))
        if args[0]=='/usr/bin/systemd-creds':
            assert args[1:]==['decrypt','--name=runtime','--newline=no','-','-']
            return types.SimpleNamespace(returncode=0,stdout=raw,stderr=b'')
        assert args[:7]==['/usr/bin/docker','--host','unix:///var/run/docker.sock','exec','-i','c'*64,'node']
        assert kwargs['input']==b'1'*64+b'\n'
        return types.SimpleNamespace(returncode=0,stdout=b'{"status":"synthetic-public-receipt"}',stderr=b'')
    monkeypatch.setattr(m.subprocess,'run',run)
    return m,calls,run,secrets


def test_only_database_password_crosses_stdin_and_public_receipt_returns(harness):
    m,calls,_,_=harness
    assert m.operate('c'*64,'public program')=={'status':'synthetic-public-receipt'}
    assert len(calls)==2 and calls[1][1]==b'1'*64+b'\n'


@pytest.mark.parametrize('damage',['reader','cipher-mode','cipher-link','reader-link','fifo'])
def test_file_metadata_and_reader_digest_refuse_before_decrypt(harness,damage):
    m,calls,_,_=harness
    if damage=='reader':
        m.READER.chmod(0o600)
        m.READER.write_bytes(b'changed')
    elif damage=='cipher-mode':
        m.CIPHER.chmod(0o644)
    elif damage=='fifo':
        m.CIPHER.unlink()
        os.mkfifo(m.CIPHER,0o400)
    else:
        target=m.CIPHER if damage=='cipher-link' else m.READER
        actual=target.with_suffix('.original')
        target.rename(actual)
        target.symlink_to(actual)
    with pytest.raises((ValueError,OSError)):
        m.operate('c'*64,'public program')
    assert calls==[]


def test_credential_change_before_docker_is_rejected(harness,monkeypatch):
    m,calls,original,_=harness
    def change(args,**kwargs):
        result=original(args,**kwargs)
        m.CIPHER.chmod(0o600)
        m.CIPHER.write_bytes(b'changed cipher')
        m.CIPHER.chmod(0o400)
        return result
    monkeypatch.setattr(m.subprocess,'run',change)
    with pytest.raises(ValueError):
        m.operate('c'*64,'public program')
    assert len(calls)==1


@pytest.mark.parametrize('kind',['decrypt-failed','bad-credential','docker-failed','timeout','oversize'])
def test_failure_output_never_includes_private_stderr_or_password(harness,monkeypatch,capsys,kind):
    m,_,original,secrets=harness
    def fail(args,**kwargs):
        is_decrypt=args[0]=='/usr/bin/systemd-creds'
        if kind=='timeout':
            raise subprocess.TimeoutExpired('private-command',20,output=b'PRIVATE_MATERIAL')
        if kind=='decrypt-failed' and is_decrypt or kind=='docker-failed' and not is_decrypt:
            return types.SimpleNamespace(returncode=1,stdout=b'',stderr=b'PRIVATE_MATERIAL')
        if kind=='bad-credential' and is_decrypt:
            return types.SimpleNamespace(returncode=0,stdout=b'PRIVATE_MATERIAL',stderr=b'')
        if kind=='oversize' and not is_decrypt:
            return types.SimpleNamespace(returncode=0,stdout=b'x'*4097,stderr=b'')
        return original(args,**kwargs)
    monkeypatch.setattr(m.subprocess,'run',fail)
    monkeypatch.setattr(m,'protect',lambda:None)
    monkeypatch.setattr(sys,'argv',['child','c'*64,'public program'])
    assert m.main()==1
    captured=capsys.readouterr()
    assert json.loads(captured.out)=={'status':'saved-work-maintenance-failed','code':'SAVED_WORK_MAINTENANCE_REFUSED'}
    assert not captured.err and 'PRIVATE_MATERIAL' not in captured.out
    assert all(value not in captured.out for value in secrets.values())


@pytest.mark.parametrize('identifier,program',[('wrong','public'),('c'*64,''),('c'*64,'x'*65537)])
def test_invalid_target_rejected_before_credentials(harness,identifier,program):
    m,calls,_,_=harness
    with pytest.raises(ValueError):
        m.operate(identifier,program)
    assert calls==[]


def test_actual_maintenance_child_disables_core_dumps_and_process_dumping():
    program=("import ctypes,json,resource,runpy;"
        "m=runpy.run_path("+repr(str(HERE/'saved-work-maintenance.py'))+");m['protect']();"
        "print(json.dumps({'core':resource.getrlimit(resource.RLIMIT_CORE),"
        "'dumpable':ctypes.CDLL(None).prctl(3,0,0,0,0)}))")
    result=subprocess.run([sys.executable,'-I','-B','-c',program],capture_output=True,timeout=10,check=True)
    assert json.loads(result.stdout)=={'core':[0,0],'dumpable':0}
