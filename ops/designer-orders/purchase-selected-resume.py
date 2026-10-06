"""Observe the already committed stopped successor, then use original start/admission.

This supplement never performs owner-state transition or renews the original
completion grant. All original live guards, backup checks and startup probes run.
"""
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import types

ORIGINAL = Path('/var/tmp/ido-purchase-complete-447dc1bc5575/run.py')
ORIGINAL_SHA = 'ea9f77212e81335a5cfc3f7f8771f4e48c9414fae421f3e5845993878cc09bd1'
PRIVATE = Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')
TARGET = '58fe7f563bc160ec9025b9b9a1b8f0cd3aa3adc89513d5414338632d3e0da8c7'


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_SELECTED_RESUME_REFUSED')


def read(path, mode, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        m = os.fstat(fd)
        require(stat.S_ISREG(m.st_mode) and m.st_uid == 0 and m.st_nlink == 1
                and stat.S_IMODE(m.st_mode) == mode and 0 < m.st_size <= limit)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(limit + 1)
        require(len(raw) == m.st_size)
        return raw
    finally:
        os.close(fd)


def observe_selected(switch):
    """No-op only for this exact persisted successor; never fall back to mutation."""
    require(switch.completion_window is not None)
    before_window = switch.C.read(switch.completion_window.path, mode=0o400)
    require(switch.journal.assert_lease() is True)
    require(switch.C.read(switch.intent, mode=0o400) == switch.C.canonical(switch.record))
    for name in ('service-start-dispatch', 'service-stop-dispatch', 'admission-intent', 'admission-complete'):
        require(not switch.exists(switch.C.PRIVATE / ('purchase-' + name + '.json')))
    require(switch.selected_guard() is True)
    state = switch.reader.read()
    require(state['runtimeTemplateSha256'] == TARGET == switch.record['afterTemplateSha256']
            and state['revision'] == 3181 and state['status'] == 'stopped'
            and state['pending'] is None and state['resources']['container'] == {}
            and state['resources']['network'] == {}
            and state['resources']['volume'] == {
                r: 'ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-' + r
                for r in ('app-db', 'identity-db')})
    switch.new_state.validate(state, switch.R_ID, switch.R_AUTHORITY)
    require(switch.selected_guard() is True and switch.reader.read() == state)
    require(switch.C.read(switch.completion_window.path, mode=0o400) == before_window)
    print(json.dumps(dict(status='purchase-selected-state-observed', revision=3181,
                         stateTransitionRerun=False, completionWindowRenewed=False)), flush=True)
    return dict(status='purchase-selected-stopped', admissionOpened=False, releaseReady=False)


def main():
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    raw = read(ORIGINAL, 0o400, 4000000)
    require(hashlib.sha256(raw).hexdigest() == ORIGINAL_SHA)
    window_raw = read(PRIVATE / 'purchase-completion-window.json', 0o400, 65536)
    result = subprocess.run(['/usr/bin/systemctl', 'show',
        'ido-purchase-complete-447dc1bc5575.service', '--no-pager',
        '--property=ActiveState,SubState,MainPID,ControlPID,Job'],
        capture_output=True, timeout=15, check=True)
    fields = dict(line.split('=', 1) for line in result.stdout.decode().splitlines())
    require(fields == dict(ActiveState='failed', SubState='failed', MainPID='0', ControlPID='0', Job=''))
    original = types.ModuleType('verified_original_completion')
    original.__file__ = str(ORIGINAL)
    exec(compile(raw, str(ORIGINAL), 'exec'), original.__dict__)
    prepare = original.prepare
    def resumed_prepare():
        root, current, verify, execution, backup = prepare()
        require(read(PRIVATE / 'purchase-completion-window.json', 0o400, 65536) == window_raw)
        original_verify = verify
        def verify_resume():
            require(read(PRIVATE / 'purchase-completion-window.json', 0o400, 65536) == window_raw)
            return original_verify()
        cls = execution.F.S.PurchaseSwitch
        cls.R_ID, cls.R_AUTHORITY = execution.F.S.R.ID, execution.F.S.R.AUTHORITY
        cls.select = observe_selected
        return root, current, verify_resume, execution, backup
    original.prepare = resumed_prepare
    sys.argv = [str(ORIGINAL), 'complete-installed-purchase']
    return original.run()


if __name__ == '__main__':
    sys.exit(main())
