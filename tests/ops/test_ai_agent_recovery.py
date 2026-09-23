"""Fixed delivery and recovery boundaries; systemd is an explicit fixture."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import types
import unittest

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    path = ROOT / 'ops/management' / (name + '.py')
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value); return value


class RecoveryContracts(unittest.TestCase):
    def test_pinned_runtime_only_changes_agent_and_runtime_directory(self):
        d = load('derive-ai-agent-repair')
        parent = ROOT / '.tmp/ai-operations-runtime-20260923-v1'
        result = d.derive(lambda name: (parent / name).read_bytes())
        old = json.loads((parent / 'runtime/linux-runtime-template.json').read_bytes().replace(d.BEFORE.encode(), d.AFTER.encode()))
        new = json.loads(result['runtime/linux-runtime-template.json'])
        self.assertEqual(new['compose']['services']['agent']['image'], d.AGENT)
        new['compose']['services']['agent']['image'] = old['compose']['services']['agent']['image']
        self.assertEqual(new, old)
        self.assertEqual(result['operations/ai-digital-model-v1.png'], (parent / 'operations/ai-digital-model-v1.png').read_bytes())
        self.assertEqual(len(result), 90)
        with self.assertRaises(ValueError): d.derive(lambda name: b'changed')

    @unittest.skipUnless(hasattr(os, 'geteuid') and os.geteuid() == 0, 'root-owned Linux evidence')
    def test_original_tree_repeat_reads_and_symlink_rejection(self):
        r = load('ai-agent-recovery-host')
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for i in range(36): (root / str(i)).write_bytes(b'original')
            first = r.evidence_tree(root)
            self.assertEqual(r.evidence_tree(root), first)
            (root / '0').write_bytes(b'changed')
            self.assertNotEqual(r.evidence_tree(root), first)
            (root / '0').unlink(); (root / '0').symlink_to(root / '1')
            with self.assertRaises(ValueError): r.evidence_tree(root)

    def test_expired_recovery_cannot_start_but_can_close_without_original_rewrite(self):
        r = load('ai-agent-recovery-host')
        base = types.SimpleNamespace(Switch=object)
        derive = types.SimpleNamespace(BEFORE='before', AFTER='after', PARENT='old')
        delivery = dict(runtimeManifest='new', beforeTemplate='old-template', afterTemplate='new-template', scope={'operation': 'one'})
        host = r.host_class(base, derive, delivery, None)()
        original_checks = []
        host.lease = lambda: True; host.original = lambda: original_checks.append(True)
        host.authorize = lambda scope: scope == delivery['scope']
        host.folder = Path('/fixed'); host.intent = dict(scope=delivery['scope'], started={})
        host.C = types.SimpleNamespace(read=lambda *a, **k: json.dumps(host.intent).encode())
        host.window = types.SimpleNamespace(elapsed=lambda *args: 1801, clock=lambda: {})
        with self.assertRaises(ValueError): host.guard('start')
        self.assertEqual(len(original_checks), 1)
        self.assertTrue(host.guard('cleanup'))
        self.assertEqual(len(original_checks), 1)
        host.authorize = lambda scope: False
        with self.assertRaises(ValueError): host.guard('cleanup')

    def test_failure_after_start_closes_and_never_repeats_start(self):
        r = load('ai-agent-recovery-host')
        delivery = dict(runtimeManifest='new', beforeTemplate='old-template', afterTemplate='new-template', scope={'operation': 'one'})
        cls = r.host_class(types.SimpleNamespace(Switch=object), types.SimpleNamespace(BEFORE='before', AFTER='after', PARENT='old'), delivery, None)
        with tempfile.TemporaryDirectory() as temporary:
            host = cls(); host.folder = Path(temporary) / 'recovery'
            host.check = lambda: r.require(not host.folder.exists())
            calls = []; records = []
            host.C = types.SimpleNamespace(fsync_directory=lambda p: None)
            host.window = types.SimpleNamespace(clock=lambda: {})
            host.reader = types.SimpleNamespace(read=lambda: {'status': 'stopped'})
            host.record = lambda name, value: records.append((name, value))
            host.guard = lambda *args: True; host.select = lambda: calls.append('select'); host.stopped = lambda: True
            host.units = types.SimpleNamespace(UNITS=('main', 'recovery'), MAIN='main')
            def systemctl(*args, **kwargs):
                if args[0] == 'show': return b'inactive'
                calls.append(args[0]); return b''
            host.systemctl = systemctl
            host.health = types.SimpleNamespace(verify_ready=lambda *args: False)
            host.fail_closed = lambda: calls.append('close-stop')
            with self.assertRaises(ValueError): host.recover(lambda scope: scope == delivery['scope'])
            self.assertEqual(calls, ['select', 'start', 'close-stop'])
            with self.assertRaises(ValueError): host.recover(lambda scope: True)
            self.assertEqual(calls.count('start'), 1)
            self.assertFalse(any(name == 'complete' for name, _ in records))


if __name__ == '__main__': unittest.main()
