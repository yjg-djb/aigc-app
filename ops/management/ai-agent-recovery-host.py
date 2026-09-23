"""One separately authorized service recovery; no migration, review or DB restore.

The original failed maintenance and encrypted backup tree are immutable inputs.
Only a fresh, explicit recovery intent may start the fixed repaired successor.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import stat

ORIGINAL = 'ai-operations-switch-20260923-v1'
FOLDER = 'ai-agent-recovery-20260923-v1'


def require(value):
    if value is not True: raise ValueError('AI_AGENT_RECOVERY_REFUSED')


def sha(raw): return hashlib.sha256(raw).hexdigest()
def identity(value):
    return (value.st_dev, value.st_ino, value.st_uid, value.st_gid, value.st_mode,
            value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)


def evidence_tree(root):
    """Hash protected original files, including encrypted archives, without disclosure."""
    rows = []
    require(root.is_dir() and not root.is_symlink())
    for path in sorted(root.rglob('*')):
        before = path.lstat()
        require(before.st_uid == 0 and not before.st_mode & 0o022 and not stat.S_ISLNK(before.st_mode))
        if stat.S_ISDIR(before.st_mode): continue
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 < before.st_size <= 8 * 1024 * 1024)
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            require(identity(os.fstat(fd)) == identity(before))
            with os.fdopen(fd, 'rb', closefd=False) as stream: raw = stream.read(8 * 1024 * 1024 + 1)
            require(identity(os.fstat(fd)) == identity(before) and identity(path.lstat()) == identity(before))
        finally: os.close(fd)
        rows.append(dict(path=path.relative_to(root).as_posix(), bytes=len(raw), sha256=sha(raw)))
    require(len(rows) == 36)
    return rows


def host_class(base, derive, delivery, readback):
    for key, value in dict(BEFORE=derive.BEFORE, AFTER=derive.AFTER, OLD_MANIFEST=derive.PARENT,
        NEW_MANIFEST=delivery['runtimeManifest'], OLD_TEMPLATE=delivery['beforeTemplate'],
        NEW_TEMPLATE=delivery['afterTemplate'], OPERATION_FOLDER=FOLDER).items(): setattr(base, key, value)

    class Recovery(base.Switch):
        def verify_delivery(self):
            require(self.verifier.verify(self.installed_sha) == self.sources)
            expected = derive.derive(lambda name: self.C.read(Path(derive.BEFORE) / name))
            require(sha(expected['ai-deployment-manifest.json']) == delivery['runtimeManifest'])
            require(all(self.C.read(Path(derive.AFTER) / name, mode=0o444) == raw for name, raw in expected.items()))
            require(self.C.inspect('image', derive.AGENT)['Id'] == derive.AGENT)
            return True

        def original(self):
            self.lease()
            require(evidence_tree(self.C.PRIVATE / ORIGINAL) == delivery['originalEvidence'])
            root = self.C.PRIVATE / ORIGINAL
            def read(name): return json.loads(self.C.read(root / (name + '.json'), mode=0o400))
            require(read('cleanup-complete') == dict(admissionOpen=False, ownedProcessesStopped=True, volumesRemoved=False))
            require(read('failure') == dict(admissionOpen=False, automaticRetry=False, databasesRestored=False))
            self.frozen = read('activation-plan'); self.activation = self.frozen['activation']
            require(self.activation['maintenanceId'] == 'eff2b722-7d90-4e09-a78b-8907dfb41d89')
            require(read('activation-verified')['activationVerified'] is True and read('databases-released')['volumesRemoved'] is False)
            return True

        def stopped_readonly(self):
            self.lease(); require(all(not g.verify() for g in self.gates.values()))
            require(self.health.verify_all_stopped() is True)
            state = self.reader.read()
            require(state['status'] == 'stopped' and state['pending'] is None
                and not state['resources']['container'] and not state['resources']['network'])
            for volume in state['resources']['volume'].values():
                require(self.C.docker(['container', 'ls', '-aq', '--filter', 'volume=' + volume]).strip() == b'')
            return True

        def check(self):
            self.verify_delivery(); self.verify_release_inputs(); self.original(); self.stopped_readonly()
            require(self.selected() == 'before' and self.binding.verify_effective_units('before') is True)
            state = self.reader.read()
            require(state['revision'] == 2244 and len(state['resources']['volume']) == 2)
            self.binding.baseline_units()
            require(not self.folder.exists() and not self.folder.is_symlink())
            return dict(status='agent-recovery-preflight-passed', paidCalls=0, servicesStarted=0)

        def guard(self, action='select'):
            self.lease()
            if action != 'cleanup': self.original()
            require(callable(self.authorize) and self.authorize(copy.deepcopy(delivery['scope'])) is True)
            require(self.intent is not None and json.loads(self.C.read(self.folder / 'intent.json', mode=0o400)) == self.intent)
            require(self.intent['scope'] == delivery['scope'])
            if action != 'cleanup':
                elapsed = self.window.elapsed(self.intent['started'], self.window.clock())
                require(elapsed < (1140 if action == 'start' else 1800))
            return True

        def live_activation(self):
            self.guard('finish')
            require(self.selected() == 'after' and self.admission() is False and self.binding.verify_effective_units('after') is True)
            def source():
                state = self.reader.read(); cid = state['resources']['container']['app-db']
                spec = self.runtimes['after']['template']['compose']['services']['app-db']
                observed = self.C.inspect('container', cid)
                require(state['status'] == 'ready' and observed['State']['Running'] is True and observed['Image'] == spec['image']
                    and observed['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == self.C.ID
                    and observed['Config']['Labels'].get('io.ido.mobile-candidate-role') == 'app-db')
                return dict(containerId=cid, image=spec['image'], user=spec['environment']['POSTGRES_USER'], database=spec['environment']['POSTGRES_DB'])
            snapshot = readback.read(self.C, source, self.entry.IDENTITIES['databaseIdentity'], self.activation, lambda: self.guard('finish'))
            require(readback.classify(snapshot, self.activation, 'ali-green-baseline-none-v1') is True)
            return True

        def fail_closed(self):
            self.guard('cleanup'); self.close_gates()
            self.systemctl('stop', *self.units.UNITS, timeout=630); self.stopped_readonly()
            self.record('failure', dict(admissionOpen=False, processesStopped=True, automaticRetry=False, databasesRestored=False))

        def recover(self, authorize):
            self.authorize = authorize; require(authorize(copy.deepcopy(delivery['scope'])) is True)
            self.check()
            self.intent = dict(scope=delivery['scope'], started=self.window.clock(), state=self.reader.read())
            self.folder.mkdir(mode=0o700); self.C.fsync_directory(self.folder.parent); self.record('intent', self.intent)
            try:
                self.guard(); self.select(); self.guard('start'); self.stopped()
                for unit in self.units.UNITS:
                    if self.systemctl('show', unit, '--property=ActiveState', '--value').strip() == b'failed':
                        self.systemctl('reset-failed', unit)
                self.record('start-claim', dict(unit=self.units.MAIN, template=delivery['afterTemplate']))
                self.systemctl('start', self.units.MAIN, timeout=630)
                self.guard('finish'); require(self.health.verify_ready('after', False) is True)
                self.live_activation(); self.live_database(); require(self.web_health('after') is True)
                self.record('open-intent', dict(manifest=delivery['runtimeManifest']))
                gate = self.gates['after']; self.C.write_new(gate.DIRECTORY / 'open.json', gate.RECORD, 0o444)
                require(self.health.verify_ready('after', True) is True)
                self.record('complete', dict(admissionOpen=True, servicesHealthy=True, paidCalls=0, displayAccepted=False))
                return dict(status='agent-recovered', paidCalls=0, displayAccepted=False)
            except BaseException:
                self.fail_closed(); raise

        def cleanup(self, authorize):
            self.authorize = authorize
            self.intent = json.loads(self.C.read(self.folder / 'intent.json', mode=0o400))
            self.fail_closed()
            return dict(status='agent-recovery-stopped', paidCalls=0)

    return Recovery
