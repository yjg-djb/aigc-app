"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-12
runtime to this runtime.

The creation-review-12 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-12 timer.
"""
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
NAME = 'ido-creation-review13-retention-' + ID
PREVIOUS = 'ido-creation-review12-retention-' + ID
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


def own(host):
    runner = host.folder/'maintenance.py'
    service, timer = units(NAME, 'IDO recommendation session and viewing history retention (creation-review-13 runtime)', runner, 'prune-creation-review13', host.C.PRIVATE)
    return {runner: (ENTRY, 0o400), ROOT/(NAME+'.service'): (service, 0o644), ROOT/(NAME+'.timer'): (timer, 0o644)}


def previous(host):
    # Exactly the units the 2026-10-26 creation-review-12 switch installed (ops/creation-review12-release-20261026/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the creation-review-10 timer.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-12 runtime)', runner, 'prune-creation-review12', host.C.PRIVATE)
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
    for path in own(host): require(not path.exists() and not path.is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')
    return True


def verify(host, enabled=False):
    verify_files(host, own(host))
    state = unit_state(host, NAME)
    if enabled: require(state == (b'enabled', b'active'), 'MAINLINE_AI_RETENTION_NOT_ACTIVE')
    return True


def install_own(host):
    """Before downtime: install our units disabled; the previous timer keeps running until the switch succeeds."""
    host.guard(); check_takeover(host)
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
