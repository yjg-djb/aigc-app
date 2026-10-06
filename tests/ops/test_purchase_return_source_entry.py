"""Only the pinned, exited failure may receive a graceful supervisor interrupt."""
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch
import test_purchase_abort_before_install as T

E = T.A.load('purchase-return-source-template')


class SourceReturnEntryTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.state = dict(Id=E.UNIT, ActiveState='active', SubState='running', MainPID='123')
        self.argv = b'\0'.join(v.encode() for v in ['/usr/bin/python3', '-I', '-B', '-u', E.ENTRY,
            'update-after-unstarted-return', ''])
        self.worker = dict(Status='exited', Running=False, ExitCode=1)
        self.binding = dict(image='pinned-image', name='ido-purchase-migration-'+'a'*32,
            mounts={'/app/ops/designer-orders': dict(source=
                '/srv/ido-mobile-candidate-v1/purchase-controller-b3df393d9735/frozen/maintenance')})
        self.progress = {}
        def read(path, mode):
            values = {'purchase-worker-binding.json':self.binding,
                'purchase-worker-dispatch.json':dict(format='ido-purchase-worker-dispatch-v1', binding=self.binding),
                'progress.json':self.progress}
            return json.dumps(values[path.name]).encode()
        self.common = types.SimpleNamespace(ID='a'*32, PRIVATE=Path('/owned'), read=read)
        self.base = types.SimpleNamespace(I=types.SimpleNamespace(IMAGE='pinned-image'),
            P=types.SimpleNamespace(F=types.SimpleNamespace(W=types.SimpleNamespace(container_state=lambda *_:self.worker))))
        def command(args):
            self.calls.append(args)
            self.state = dict(self.state, MainPID='0', ActiveState='failed', SubState='failed')
            return b''
        for target, name, value in [(E,'unit_state',lambda:dict(self.state)), (E,'command',command),
            (E,'read',lambda *_:b'fixture-authenticated-entry'),
            (E,'ENTRY_SHA',E.hashlib.sha256(b'fixture-authenticated-entry').hexdigest()),
            (Path,'read_bytes',lambda _:self.argv)]:
            context = patch.object(target,name,value); context.start(); self.addCleanup(context.stop)

    def finish(self): E.finish_supervisor(self.common,self.base,lambda _:None)

    def test_exact_failed_task_gets_one_interrupt_and_no_restart(self):
        self.finish(); self.finish()
        self.assertEqual(self.calls,[['/usr/bin/systemctl','kill','--kill-whom=main','--signal=SIGINT',E.UNIT]])

    def test_active_installer_or_new_journal_never_interrupted(self):
        self.worker.update(Status='running',Running=True)
        with self.assertRaises(ValueError):self.finish()
        self.worker.update(Status='exited',Running=False)
        self.progress['purchaseMigration']={}
        with self.assertRaises(ValueError):self.finish()
        self.assertEqual(self.calls,[])

    def test_foreign_process_or_source_never_interrupted(self):
        self.argv = b'/usr/bin/python3\0foreign.py\0'
        with self.assertRaises(ValueError):self.finish()
        self.assertEqual(self.calls,[])

    def test_foreign_image_or_controller_mount_refuses(self):
        self.binding['image']='foreign'
        with self.assertRaises(ValueError):self.finish()
        self.binding['image']='pinned-image'
        self.binding['mounts']['/app/ops/designer-orders']['source']='/foreign'
        with self.assertRaises(ValueError):self.finish()
        self.assertEqual(self.calls,[])

    def test_unit_changed_before_signal_refuses(self):
        changed=dict(self.state,MainPID='456')
        with patch.object(E,'unit_state',side_effect=[dict(self.state),changed]):
            with self.assertRaises(ValueError):self.finish()
        self.assertEqual(self.calls,[])

    def test_busy_supervisor_is_not_force_killed(self):
        with patch.object(E,'command',side_effect=lambda args:self.calls.append(args)), \
             patch.object(E.time,'monotonic',side_effect=[0,181]):
            with self.assertRaisesRegex(ValueError,'STILL_BUSY'):self.finish()
        self.assertEqual(len(self.calls),1)


if __name__=='__main__':unittest.main()
