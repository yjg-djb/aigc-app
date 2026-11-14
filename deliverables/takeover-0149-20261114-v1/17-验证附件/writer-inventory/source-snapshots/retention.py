"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-32
runtime to this runtime.

The creation-review-32 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-32 timer.
"""
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
NAME = 'ido-creation-review33-retention-' + ID
EARLIER = ('creation-review33-switch-20261107-v1',)
RECOVERY_VERIFY = None  # Bound read-only recovery audit from the sealed host factory.
PREVIOUS = 'ido-creation-review32-retention-' + ID
ROOT = Path('/etc/systemd/system')
ENTRY = None  # Sealed entry bytes (this switch's run.py), set by the loader.


def require(ok, code='MAINLINE_AI_RETENTION_REFUSED'):
    if ok is not True: raise ValueError(code)


def units(name, description, runner, action, private):
    service = f"""[Unit]
Description={description}
After=docker.service
[Service]
Type=oneshot
User=root
UMask=0077
Restart=no
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths={private}
TimeoutStartSec=120
ExecStart=/usr/bin/python3 -I -B {runner} {action}
StandardOutput=journal
StandardError=journal
""".encode()
    timer = f"""[Unit]
Description=Daily IDO recommendation retention
[Timer]
OnCalendar=*-*-* 04:20:00 Asia/Shanghai
RandomizedDelaySec=600
Persistent=true
Unit={name}.service
[Install]
WantedBy=timers.target
""".encode()
    return service, timer


def own(host, folder=None):
    runner = (folder or host.folder)/'maintenance.py'
    service, timer = units(NAME, 'IDO recommendation session and viewing history retention (creation-review-33 runtime)', runner, 'prune-creation-review33', host.C.PRIVATE)
    return {runner: (ENTRY, 0o400), ROOT/(NAME+'.service'): (service, 0o644), ROOT/(NAME+'.timer'): (timer, 0o644)}


def previous(host):
    # Exactly the units the 2026-10-29 creation-review-32 switch installed (ops/creation-review32-release-20261104/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-32 runtime)', runner, 'prune-creation-review32', host.C.PRIVATE)
    return {runner: (None, 0o400), ROOT/(PREVIOUS+'.service'): (service, 0o644), ROOT/(PREVIOUS+'.timer'): (timer, 0o644)}


def unit_state(host, name):
    for kind in ('service', 'timer'):
        value = host.systemctl('show', name+'.'+kind, '--property=FragmentPath,DropInPaths,NeedDaemonReload').decode()
        fields = dict(line.split('=', 1) for line in value.strip().splitlines())
        require(fields == dict(FragmentPath=str(ROOT/(name+'.'+kind)), DropInPaths='', NeedDaemonReload='no'), 'MAINLINE_AI_RETENTION_UNIT_CHANGED')
    # `show` exits 0 for disabled/inactive units, unlike is-enabled/is-active.
    value = host.systemctl('show', name+'.timer', '--property=UnitFileState,ActiveState').decode()
    fields = dict(line.split('=', 1) for line in value.strip().splitlines())
    require(set(fields) == {'UnitFileState', 'ActiveState'}, 'MAINLINE_AI_RETENTION_UNIT_CHANGED')
    return fields['UnitFileState'].encode(), fields['ActiveState'].encode()


def verify_files(host, assets):
    for path, (raw, mode) in assets.items():
        content = host.C.read(path, mode=mode)
        require(raw is None or content == raw, 'MAINLINE_AI_RETENTION_FILE_CHANGED')
    return True


def check_takeover(host):
    host.lease()
    verify_files(host, previous(host))
    require(unit_state(host, PREVIOUS) == (b'enabled', b'active'), 'MAINLINE_AI_PREVIOUS_RETENTION_NOT_ACTIVE')
    stale = leftover(host)
    for path in own(host):
        if stale and path.parent == ROOT: continue
        require(not path.exists() and not path.is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')
    return True


def leftover(host):
    """None, or the earlier attempt of this release whose exact units are installed, disabled and inactive, and which
    failed and was restored (failure.json and recovered-old.json, no complete.json). Its runner stays in its folder."""
    unit_paths = (ROOT/(NAME+'.service'), ROOT/(NAME+'.timer'))
    if not any(p.exists() or p.is_symlink() for p in unit_paths): return None
    for attempt in EARLIER:
        folder = host.C.PRIVATE/attempt
        if not folder.is_dir() or folder.is_symlink(): continue
        try: verify_files(host, {p: v for p, v in own(host, folder).items() if p in unit_paths})
        except (ValueError, OSError): continue
        require(unit_state(host, NAME) == (b'disabled', b'inactive') and (folder/'failure.json').is_file() and (folder/'recovered-old.json').is_file()
                and not (folder/'complete.json').exists() and not (folder/'complete.json').is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')
        require(callable(RECOVERY_VERIFY) and RECOVERY_VERIFY(host) is True, 'UNIFIED_RETENTION_RECOVERY_UNCONFIRMED')
        require(host.systemctl('show',NAME+'.service','--property=ActiveState','--value').strip() in (b'inactive',b'failed'),
            'UNIFIED_RETENTION_JOB_STILL_RUNNING')
        return attempt
    raise ValueError('MAINLINE_AI_RETENTION_ALREADY_INSTALLED')


def verify(host, enabled=False):
    verify_files(host, own(host))
    state = unit_state(host, NAME)
    if enabled: require(state == (b'enabled', b'active'), 'MAINLINE_AI_RETENTION_NOT_ACTIVE')
    return True


def install_own(host):
    """Before downtime: install our units disabled; the previous timer keeps running until the switch succeeds."""
    host.guard(); check_takeover(host)
    stale = leftover(host)
    if stale:
        host.record('retention-leftover-replaced', dict(attempt=stale, units=[NAME+'.service', NAME+'.timer']))
        for path in (ROOT/(NAME+'.service'), ROOT/(NAME+'.timer')): path.unlink()
        host.systemctl('daemon-reload')
    for path, (raw, mode) in own(host).items(): host.C.write_new(path, raw, mode)
    host.C.command(['/usr/bin/systemd-analyze', 'verify', str(ROOT/(NAME+'.service')), str(ROOT/(NAME+'.timer'))], timeout=20)
    host.systemctl('daemon-reload'); verify(host)
    host.record('retention-installed', dict(timer=NAME+'.timer', retentionDays=30, enabled=False))


def take_over(host):
    """After the new runtime is live and open: stop the previous timer, start ours."""
    host.guard('finish'); verify(host); verify_files(host, previous(host))
    host.systemctl('disable', '--now', PREVIOUS+'.timer')
    require(unit_state(host, PREVIOUS) == (b'disabled', b'inactive'), 'MAINLINE_AI_PREVIOUS_RETENTION_STILL_ACTIVE')
    host.systemctl('enable', '--now', NAME+'.timer'); verify(host, enabled=True)
    host.record('retention-taken-over', dict(previousTimer=PREVIOUS+'.timer', timer=NAME+'.timer', retentionDays=30))


def disable_own(host):
    # A partial installation is retained for inspection, never overwritten or deleted.
    timer = ROOT/(NAME+'.timer')
    if timer.exists() or timer.is_symlink():
        raw, mode = own(host)[timer]
        require(host.C.read(timer, mode=mode) == raw, 'MAINLINE_AI_RETENTION_FOREIGN_UNIT')
        host.systemctl('disable', '--now', NAME+'.timer')
    return True


def restore_previous(host):
    """Old runtime live again: the verified previous timer must be enabled and active."""
    disable_own(host); verify_files(host, previous(host))
    if unit_state(host, PREVIOUS) != (b'enabled', b'active'): host.systemctl('enable', '--now', PREVIOUS+'.timer')
    require(unit_state(host, PREVIOUS) == (b'enabled', b'active'), 'MAINLINE_AI_PREVIOUS_RETENTION_NOT_RESTORED')
    return True
