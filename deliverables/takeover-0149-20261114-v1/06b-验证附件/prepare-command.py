"""Prepare fixed reviewed lifecycle-detail input; never execute it on the host."""
import base64
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('detail_memory_factory', HERE / 'sealed-memory-command.py')
F = importlib.util.module_from_spec(spec)
spec.loader.exec_module(F)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def build_source(sources):
    template = (HERE / 'detail-template.py').read_text(encoding='utf-8')
    bundle = {role:{'bytes':len(raw),'sha256':sha(raw),'gzipBase64':F.packed(raw)} for role,raw in sources.items()}
    return template.replace('__MODULE_BUNDLE__',repr(bundle)).encode()


def main():
    pins = json.loads((HERE / 'input-pins.json').read_bytes())
    assert set(pins) == {'metadata','lifecycle','detail'}
    sources = {}
    for role,pin in pins.items():
        raw = Path(pin['path']).read_bytes()
        assert len(raw) == pin['bytes'] and sha(raw) == pin['sha256'], role
        sources[role] = raw
        with (HERE / ('sealed-' + role + '.py')).open('xb') as stream:
            stream.write(raw)
    raw = build_source(sources)
    compile(raw,'detail-sealed.py','exec')
    base = F.command(raw).encode()
    sudo = F.command(raw,sudo=True).encode()
    assert sudo == b'sudo ' + base and b'\r' not in sudo and max(map(len,sudo.splitlines())) < 1000
    for name,content in [('detail-sealed.py',raw),('base-command-test-only.txt',base),('06b-detail-readonly-command.txt',sudo)]:
        with (HERE / name).open('xb') as stream:
            stream.write(content)
    metadata = dict(format='ido-launch0149-lifecycle-detail-command-local-v1',status='prepared-not-host-executed',
        modulePins={role:{'bytes':row['bytes'],'sha256':row['sha256']} for role,row in pins.items()},
        sealedSource={'bytes':len(raw),'sha256':sha(raw)}, command={'bytes':len(sudo),'characters':len(sudo.decode()),'sha256':sha(sudo)},
        maximumShellInputLineBytes=max(map(len,sudo.splitlines())),outputLimit=262144,
        oldImageObservationRepeated=False,permissionsChanged=False,servicesChanged=False,databaseWrites=0,
        buildReady=False,deploymentReady=False,serverExecuted=False,clipboardReadbackVerified=False)
    (HERE / 'command-metadata.json').write_bytes((json.dumps(metadata,indent=2)+'\n').encode())
    print(json.dumps(metadata,sort_keys=True))


if __name__ == '__main__':
    main()
