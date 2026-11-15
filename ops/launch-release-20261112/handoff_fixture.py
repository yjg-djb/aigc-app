"""Local 116-file candidate mapping only; no host authority or database start."""
import json
import os
from pathlib import Path
from resource_fixture import canonical,sha,IMAGE


def candidate(root,base,fixture,operation):
    source=root/'candidate';original=json.loads((source/'ai-deployment-manifest.json').read_bytes())
    target=base/'new-runtime';execution=fixture['executionId'];older=fixture['inputs']
    target.mkdir(mode=0o755);data={}
    for name,pin in original['files'].items():
        raw=(source/name).read_bytes();assert len(raw)==pin['bytes'] and sha(raw)==pin['sha256']
        raw=raw.replace(original['destination'].encode(),str(target).encode()).replace(b'34bcd68236c945dcaa6c181b1d505867',execution.encode())
        if name.endswith('linux-state.py'):
            anchor=b'PARTS = ("var", "lib", "ido-mobile-candidate-v1")';assert raw.count(anchor)==1
            raw=raw.replace(anchor,('PARTS = '+repr(fixture['statePath'].parent.parts[1:])).encode())
        data[name.replace('34bcd68236c945dcaa6c181b1d505867',execution)]=raw
    template=json.loads(data['runtime/linux-runtime-template.json'])
    for service in template['compose']['services'].values():service['image']=IMAGE
    for launcher in template['launchers']:
        matches=[name for name,pin in original['files'].items() if Path(name).name==launcher['name'] and pin['sha256']==launcher['sha256']]
        assert matches
        raw=data[matches[0].replace('34bcd68236c945dcaa6c181b1d505867',execution)]
        launcher.update(bytes=len(raw),sha256=sha(raw))
    data['runtime/linux-runtime-template.json']=canonical(template);pin=sha(data['runtime/linux-runtime-template.json'])
    for name in data:
        if name.endswith('.py'):data[name]=data[name].replace(original['newTemplateSha256'].encode(),pin.encode())
    plan=json.loads(data['runtime/staged-plan.json'])
    plan.update(operationId=operation,authoritySha256=fixture['authority'],runtimeDirectory=str(target),
        runtimeTemplateSha256=pin,baselineManifestSha256=older.pins['manifest'],baselineTemplateSha256=older.pins['template'])
    data['runtime/staged-plan.json']=canonical(plan)
    manifest=dict(destination=str(target),newTemplateSha256=pin,files={name:dict(bytes=len(raw),sha256=sha(raw)) for name,raw in data.items()})
    data['ai-deployment-manifest.json']=canonical(manifest)
    assert len(data)==116
    for name,raw in data.items():
        path=target/name;path.parent.mkdir(parents=True,exist_ok=True)
        path.write_bytes(raw);path.chmod(0o444)
    (target/'admission').mkdir()
    return type(older)(target,sha(data['ai-deployment-manifest.json']),pin)
