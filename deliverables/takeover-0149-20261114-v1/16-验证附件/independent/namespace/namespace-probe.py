"""Inside one owned transient unit; original parser and notifier, no Docker."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import sys
import time

OUT=Path('/var/lib/ido-mobile-candidate-v1')
def load(name):
    spec=importlib.util.spec_from_file_location(name,Path('/fixture')/(name+'.py'))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
def write(value):
    fd=os.open(OUT/'probe.json',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as stream:json.dump(value,stream,sort_keys=True)

try:
    C=load('linux-credentials');R=load('staged-runner')
    R.WATCHDOG_SECONDS=2  # Explicit test substitution, source bytes unmodified.
    assert os.geteuid()==65534
    assert Path('/usr/bin/docker').read_bytes()==b'owned-placeholder-no-docker-execution\n'
    manager_dir=Path(os.environ['CREDENTIALS_DIRECTORY'])
    fixed_dir=Path(C.CREDENTIAL_DIRECTORY)
    left=(manager_dir/'runtime').stat();right=(fixed_dir/'runtime').stat()
    assert (left.st_dev,left.st_ino)==(right.st_dev,right.st_ino)
    credential=C.read_credentials(sys.argv[1])
    credential.close()
    notifier=R.Notifier()
    notifier.send('WATCHDOG=1')
    write(dict(status='passed',mainPid=os.getpid(),uid=os.geteuid(),
        realSystemdCredentialParsed=True,sameMaterializedCredentialInode=True,
        credentialContentsDisclosed=False,dockerExecuted=False,originalNotifierSent=True,
        rootDirectory=os.path.realpath('/'),stateTarget=str(OUT)))
    running=True
    def stop(*_):
        global running
        running=False
    signal.signal(signal.SIGTERM,stop)
    while running:
        notifier.send('WATCHDOG=1');time.sleep(.2)
    notifier.send('STOPPING=1')
except BaseException as error:
    try:write(dict(status='failed',code='NAMESPACE_PROBE_FAILED',errorType=type(error).__name__,credentialContentsDisclosed=False))
    except BaseException:pass
    raise SystemExit(1)
