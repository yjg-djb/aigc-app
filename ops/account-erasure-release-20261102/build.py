"""Build only, on the exact live review20 parent. Never installs schema or switches services."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import stat
import subprocess
import sys
import uuid

PARENT = 'sha256:4cc7ca22631edc7346cebe6213fcaeaa435e5e14bb421f1606b2fe2a803942fe'
DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
RUNTIME = Path('/srv/ido-mobile-candidate-v1/creation-review20-20261030-v1')
MANIFEST = '1f4234cd7dfbed0987f946dcc45891077c5e228799d946dc1d7cc0d9c5baee69'
TEMPLATE = '9c8ed6874118a83712286bc6e8128f7c697e72d0f4608f2b650f10b80f4b8c8c'
ENV = {'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'}
CONFIG_KEYS = ('Env','Entrypoint','Cmd','User','WorkingDir','Healthcheck','ExposedPorts','Volumes','Shell','OnBuild','StopSignal')


def need(ok, code):
    if not ok:
        raise ValueError('ERASURE_BUILD_' + code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_regular(path, limit=8000000):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(stream.fileno())
        need(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and 0 <= st.st_size <= limit, 'SOURCE_FILE')
        raw = stream.read(limit + 1)
        after = os.fstat(stream.fileno())
        need((st.st_ino,st.st_dev,st.st_size,st.st_mtime_ns,st.st_ctime_ns)==(after.st_ino,after.st_dev,after.st_size,after.st_mtime_ns,after.st_ctime_ns), 'SOURCE_CHANGED')
        need(len(raw) == st.st_size, 'SOURCE_SIZE')
        return raw


def docker(*args, timeout=30):
    try:
        proc = subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*args],env=ENV,capture_output=True,timeout=timeout)
    except subprocess.TimeoutExpired:
        raise ValueError('ERASURE_BUILD_DOCKER_TIMEOUT') from None
    if proc.returncode != 0:
        codes = re.findall(rb'(?<![A-Z0-9_])(?:ERASURE_IMAGE|CHECKOUT_BOOTSTRAP)_[A-Z0-9_]{1,80}', proc.stdout + proc.stderr)
        raise ValueError(codes[-1].decode() if codes else 'ERASURE_BUILD_DOCKER_COMMAND_FAILED')
    need(len(proc.stdout) <= 8000000, 'OUTPUT_LIMIT')
    return proc.stdout


def context(folder, digest):
    raw = read_regular(folder / 'inputs.json')
    need(sha(raw) == digest, 'INPUTS_CHANGED')
    value = json.loads(raw)
    need(value['format'] == 'ido-account-erasure-image-build-v1' and value['parentImage'] == PARENT, 'INPUT_SCOPE')
    seen = set()
    for path in folder.rglob('*'):
        need(not path.is_symlink(), 'CONTEXT_LINK')
        if path.is_dir():
            continue
        name = path.relative_to(folder).as_posix()
        if name == 'inputs.json':
            continue
        raw = read_regular(path)
        need(name in value['files'] and value['files'][name] == {'bytes':len(raw),'sha256':sha(raw)}, 'CONTEXT_CHANGED')
        seen.add(name)
    need(seen == set(value['files']), 'CONTEXT_MISSING')
    return value


def baseline():
    need(sha(read_regular(RUNTIME / 'ai-deployment-manifest.json')) == MANIFEST, 'RUNTIME_CHANGED')
    need(sha(read_regular(RUNTIME / 'runtime/linux-runtime-template.json')) == TEMPLATE, 'TEMPLATE_CHANGED')
    # Only this public projection is emitted. Health is intentionally not required:
    # some live containers have no Docker HEALTHCHECK configured.
    fmt = '{"id":{{json .Id}},"image":{{json .Image}},"running":{{json .State.Running}},"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}'
    value = json.loads(docker('inspect','--type','container','--format',fmt,'ido-mobile-candidate-v1-'+DEPLOYMENT+'-api'))
    need(value['image'] == PARENT and value['running'] is True and value['deployment'] == DEPLOYMENT and value['role'] == 'api', 'LIVE_API_CHANGED')
    return value


def offline(identifier, digest):
    name = 'ido-erasure-image-check-' + uuid.uuid4().hex
    try:
        raw = docker('run','--name',name,'--network=none','--read-only','--cap-drop=ALL',
            '--security-opt=no-new-privileges','--user=1000:1000','--memory=768m','--pids-limit=128',
            '--entrypoint=node',identifier,'--experimental-transform-types',
            '/app/verify-account-erasure-image.mjs',digest,timeout=90)
        result = json.loads(raw)
        need(result['status'] == 'account-erasure-image-verified' and result['sourceManifestSha256'] == digest
             and result['admissionDefault'] == 'closed' and result['workerStarted'] is False, 'OFFLINE_PROOF')
        return result
    finally:
        # Exact owned name only; never prunes existing containers or images.
        rows = docker('container','ls','-a','--filter','name=^/'+name+'$','--format','{{.Names}}').decode().split()
        if rows:
            need(rows == [name], 'CHECK_CONTAINER_AMBIGUOUS')
            docker('rm','-f','-v',name)


def write_receipt(path, value):
    fd = os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
    with os.fdopen(fd,'w',encoding='utf8') as out:
        json.dump(value,out,sort_keys=True);out.write('\n');out.flush();os.fsync(out.fileno())


def build(folder, digest, receipt):
    need(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'HOST')
    folder, receipt = Path(folder), Path(receipt)
    need(not receipt.exists() and not receipt.is_symlink(), 'RECEIPT_EXISTS')
    inputs, original = context(folder,digest), baseline()
    parent = json.loads(docker('image','inspect',PARENT))[0]
    need(parent['Id'] == PARENT and parent['Os'] == 'linux' and parent['Architecture'] == 'amd64'
         and parent['Config']['User'] == '1000:1000', 'PARENT_PLATFORM')
    alias = inputs['parentAlias']
    need(alias == 'ido-account-erasure-parent:' + PARENT[7:], 'ALIAS_SCOPE')
    occupied = docker('image','ls','--no-trunc','--format','{{.ID}}',alias).decode().split()
    need(not occupied or occupied == [PARENT], 'ALIAS_OCCUPIED')
    if not occupied:
        docker('image','tag',PARENT,alias)
    print(json.dumps({'status':'account-erasure-image-build-started','sourceCommit':inputs['sourceCommit']}),flush=True)
    iid = folder.parent / 'image-id'
    need(not iid.exists() and not iid.is_symlink(), 'BUILD_ALREADY_ATTEMPTED')
    docker('build','--pull=false','--network=none','--no-cache','--iidfile',str(iid),
           '--file',str(folder/'Dockerfile'),str(folder),timeout=900)
    identifier = read_regular(iid,256).decode().strip()
    need(re.fullmatch('sha256:[a-f0-9]{64}',identifier), 'IMAGE_ID')
    child = json.loads(docker('image','inspect',identifier))[0]
    layers = parent['RootFS']['Layers']
    need(child['RootFS']['Layers'][:len(layers)] == layers and len(child['RootFS']['Layers']) > len(layers), 'PARENT_LAYERS')
    need(all(child['Config'].get(k) == parent['Config'].get(k) for k in CONFIG_KEYS), 'IMAGE_CONFIG_CHANGED')
    need(child['Config'].get('Labels') == {**(parent['Config'].get('Labels') or {}),**inputs['labels']}, 'LABELS_CHANGED')
    proof = offline(identifier,inputs['sourceManifestSha256'])
    need(proof['sourceCommit'] == inputs['sourceCommit'], 'SOURCE_COMMIT')
    need(baseline() == original, 'LIVE_API_CHANGED_DURING_BUILD')
    result = {'status':'account-erasure-image-built-not-deployed','sourceCommit':inputs['sourceCommit'],
        'toolCommit':inputs['toolCommit'],'image':identifier,'parentImage':PARENT,'proof':proof,
        'databaseWrites':0,'databaseInstalled':False,'servicesChanged':False,'workerStarted':False,
        'publicAdmissionEnabled':False,'mobileBuilds':0,'legalPublished':False}
    write_receipt(receipt,result)
    return result


if __name__ == '__main__':
    try:
        need(len(sys.argv) == 4,'ARGUMENTS')
        print(json.dumps(build(*sys.argv[1:]),sort_keys=True),flush=True)
    except Exception as error:
        message = str(error)
        code = message if re.fullmatch('(?:ERASURE_BUILD|ERASURE_IMAGE|CHECKOUT_BOOTSTRAP)_[A-Z0-9_]{1,80}',message) else 'ERASURE_BUILD_FAILED'
        print(json.dumps({'status':'account-erasure-image-build-failed','code':code,'automaticRetry':False,
                          'servicesChanged':False,'databaseWrites':0,'workerStarted':False}),flush=True)
        sys.exit(1)
