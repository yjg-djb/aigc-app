"""Real Linux metadata checks at RuntimeInputs' pre-import admission boundary."""
import os
from pathlib import Path


def exercise(inputs, *, prior_owner=None):
    cls=type(inputs);gate=inputs.root/'admission/open.json';directory=gate.parent
    assert not gate.exists();record=inputs.modules['linux-admission'].RECORD
    rows=[];globals_=cls.__init__.__globals__;original_load=globals_['load']
    def construct():return cls(inputs.root,inputs.pins['manifest'],inputs.pins['template'])
    def opened():gate.write_bytes(record);gate.chmod(0o444)
    def denied(name,setup,cleanup):
        loads=[]
        def track(*args,**kwargs):
            loads.append(args[0]);return original_load(*args,**kwargs)
        try:
            setup();globals_['load']=track
            try:construct()
            except (ValueError,OSError) as error:
                assert not loads,(name,loads)
                rows.append(dict(case=name,status='passed',refusedBeforeRuntimeImport=True,errorType=type(error).__name__))
            else:raise AssertionError('ADMISSION_INVALID_ACCEPTED:'+name)
        finally:
            globals_['load']=original_load;cleanup()
    assert construct().modules['linux-admission'].verify() is False
    rows.append(dict(case='closed-runtime-loads',status='passed'))
    opened()
    if prior_owner is not None:
        old=original_load('prior_runtime_inputs_regression',Path(prior_owner))
        try:old.RuntimeInputs(inputs.root,inputs.pins['manifest'],inputs.pins['template'])
        except ValueError as error:assert str(error)=='STAGED_ADMISSION_RECORD_INVALID'
        else:raise AssertionError('OLD_OPEN_GATE_FAILURE_NOT_REPRODUCED')
        rows.append(dict(case='historical-open-gate-failure-reproduced',status='passed'))
    assert construct().modules['linux-admission'].verify() is True
    rows.append(dict(case='valid-open-runtime-loads',status='passed'))
    gate.unlink()
    denied('wrong-record',lambda:(gate.write_bytes(b'{}'),gate.chmod(0o444)),gate.unlink)
    denied('wrong-mode',lambda:(opened(),gate.chmod(0o644)),gate.unlink)
    denied('wrong-owner',lambda:(opened(),os.chown(gate,1000,1000)),gate.unlink)
    denied('symlink-record',lambda:gate.symlink_to(inputs.root/'ai-deployment-manifest.json'),gate.unlink)
    link=inputs.root.parent/'admission-hardlink-fixture'
    denied('hardlinked-record',lambda:(opened(),os.link(gate,link)),lambda:(gate.unlink(),link.unlink()))
    original_mode=directory.stat().st_mode & 0o777
    denied('writable-admission-directory',lambda:directory.chmod(0o777),lambda:directory.chmod(original_mode))
    extra=directory/'other.json'
    denied('extra-admission-file',lambda:(extra.write_bytes(b'{}'),extra.chmod(0o444)),extra.unlink)
    sub=directory/'extra-directory'
    denied('extra-admission-directory',lambda:sub.mkdir(mode=0o755),sub.rmdir)
    source=inputs.root/'runtime/linux-admission.py';raw=source.read_bytes()
    denied('changed-pinned-admission-source',lambda:source.write_bytes(raw+b'\n# changed\n'),lambda:source.write_bytes(raw))
    opened();current=construct();gate.write_bytes(b'{}')
    try:current.recheck()
    except ValueError:rows.append(dict(case='open-record-mutation-recheck',status='passed'))
    else:raise AssertionError('RECHECK_ACCEPTED_MUTATION')
    finally:gate.unlink()
    inputs.recheck()
    return rows
