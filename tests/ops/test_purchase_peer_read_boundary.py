"""Changes during a readonly peer scan must invalidate the complete observation."""
import unittest
import test_purchase_stopped_writers as F


class PeerReadBoundaryTests(F.WritersTests):
    def setUp(self):
        super().setUp()
        self.database('app-db'); self.database('identity-db'); self.freeze()
        self.worker_id=self.helper()
        self.containers[self.worker_id]['State']=self.state('created')
        (self.C.PRIVATE/'purchase-worker-dispatch.json').unlink()

    def during_peer(self, change):
        original=self.C.inspect; changed=[]
        def inspect(kind, key):
            value=original(kind,key)
            if kind=='container' and key==self.worker_id and not changed:
                changed.append(True);change()
            return value
        self.C.inspect=inspect
        with self.assertRaises(ValueError): self.verify()
        self.assertEqual(changed,[True])

    def test_service_start_during_peer_read_refuses(self):
        self.during_peer(lambda:setattr(self.fixture,'running',True))

    def test_unit_configuration_change_during_peer_read_refuses(self):
        self.during_peer(lambda:setattr(self.fixture,'argv_drift',True))

    def test_original_window_expiry_during_peer_read_refuses(self):
        record=self.s.read(self.s.stop.intent)
        expired=dict(record['started'])
        for key in ('uptime','wall'): expired[key]+=record['windowSeconds']+1
        self.during_peer(lambda:setattr(self.s.stop.clock,'clock',lambda:expired.copy()))

    def test_gate_reopen_during_peer_read_refuses(self):
        self.during_peer(lambda:setattr(self.fixture,'opened',True))

    def test_source_change_during_peer_read_refuses(self):
        self.during_peer(lambda:setattr(self,'verified',False))


for name in dir(F.WritersTests):
    if name.startswith('test_') and name not in PeerReadBoundaryTests.__dict__: setattr(PeerReadBoundaryTests,name,None)

if __name__=='__main__': unittest.main()
