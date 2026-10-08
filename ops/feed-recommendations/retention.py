"""Owned daily retention unit; serialized with deployment by the existing lease."""
from pathlib import Path
import json

NAME='ido-feed-retention-34bcd68236c945dcaa6c181b1d505867'
ROOT=Path('/etc/systemd/system')
ENTRY=None

def require(ok,code='FEED_RETENTION_REFUSED'):
    if ok is not True:raise ValueError(code)


def assets(host):
    runner=host.folder/'maintenance.py'
    service=f"""[Unit]
Description=IDO recommendation session retention
After=docker.service
[Service]
Type=oneshot
User=root
UMask=0077
Restart=no
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths={host.C.PRIVATE}
TimeoutStartSec=120
ExecStart=/usr/bin/python3 -I -B {runner} prune-feed-recommendations
StandardOutput=journal
StandardError=journal
""".encode()
    timer=f"""[Unit]
Description=Daily IDO recommendation retention
[Timer]
OnCalendar=*-*-* 04:20:00 Asia/Shanghai
RandomizedDelaySec=600
Persistent=true
Unit={NAME}.service
[Install]
WantedBy=timers.target
""".encode()
    return {runner:(ENTRY,0o400),ROOT/(NAME+'.service'):(service,0o644),ROOT/(NAME+'.timer'):(timer,0o644)}


def check_new(host):
    host.lease()
    for path in assets(host):require(not path.exists() and not path.is_symlink(),'FEED_RETENTION_ALREADY_INSTALLED')


def verify(host,enabled=False):
    for path,(raw,mode) in assets(host).items():require(host.C.read(path,mode=mode)==raw,'FEED_RETENTION_FILE_CHANGED')
    for kind in ('service','timer'):
        value=host.systemctl('show',NAME+'.'+kind,'--property=FragmentPath,DropInPaths,NeedDaemonReload').decode()
        fields=dict(line.split('=',1) for line in value.strip().splitlines())
        require(fields==dict(FragmentPath=str(ROOT/(NAME+'.'+kind)),DropInPaths='',NeedDaemonReload='no'),'FEED_RETENTION_UNIT_CHANGED')
    if enabled:
        require(host.systemctl('is-enabled',NAME+'.timer').strip()==b'enabled','FEED_RETENTION_NOT_ENABLED')
        require(host.systemctl('is-active',NAME+'.timer').strip()==b'active','FEED_RETENTION_NOT_ACTIVE')
    return True


def install(host):
    host.guard();check_new(host)
    for path,(raw,mode) in assets(host).items():host.C.write_new(path,raw,mode)
    host.C.command(['/usr/bin/systemd-analyze','verify',str(ROOT/(NAME+'.service')),str(ROOT/(NAME+'.timer'))],timeout=20)
    host.systemctl('daemon-reload');verify(host)
    host.record('retention-installed',dict(timer=NAME+'.timer',retentionDays=30,enabled=False))


def enable(host):
    host.guard();verify(host)
    host.systemctl('enable','--now',NAME+'.timer');verify(host,enabled=True)
    host.record('retention-enabled',dict(timer=NAME+'.timer',retentionDays=30,enabled=True))


def disable_if_owned(host):
    # A partial installation is retained for inspection, never overwritten.
    timer=ROOT/(NAME+'.timer')
    if timer.exists() or timer.is_symlink():
        raw,mode=assets(host)[timer]
        require(host.C.read(timer,mode=mode)==raw,'FEED_RETENTION_FOREIGN_UNIT')
        host.systemctl('disable','--now',NAME+'.timer')
    return True
