"""Narrow refusal/exception regressions; no host resources or source authority."""
import os,sys,types,unittest
from pathlib import Path
from unittest.mock import patch

if os.environ.get('IDO_RELEASE_MODULES'):
    sys.path.append(os.environ['IDO_RELEASE_MODULES'])
if sys.platform=='win32':
    # The Windows tests never get past the fixed Linux-host boundary.
    sys.modules['pwd']=types.ModuleType('pwd')
import production_maintenance_prefix as P


class PrefixContractTests(unittest.TestCase):
    def broken(self,attempted):
        value=object.__new__(P.MaintenancePrefix)
        value.used=False;value.stopped=None
        value.gate=types.SimpleNamespace(used=attempted)
        value.controls=types.SimpleNamespace(host=types.SimpleNamespace(used=False))
        class Poisoned:
            def snapshot(self):raise AssertionError('MUST_NOT_REREAD_POISONED_JOURNAL')
        value.journal=Poisoned()
        def guard():raise ValueError('MAINTENANCE_WRITER_POISONED')
        value.source_guard=guard
        return value
    def test_poisoned_journal_before_dispatch_returns_refused(self):
        r=self.broken(False).run()
        self.assertEqual(r['status'],'refused')
        self.assertEqual(r['errorCode'],'MAINTENANCE_WRITER_POISONED')
        self.assertFalse(r['deploymentReady'])
    def test_poisoned_journal_after_dispatch_retains_unknown(self):
        r=self.broken(True).run()
        self.assertEqual(r['status'],'unknown')
        self.assertEqual(r['errorCode'],'MAINTENANCE_WRITER_POISONED')
        self.assertFalse(r['automaticRetry'])
    def test_failed_prefix_cannot_be_replayed(self):
        v=self.broken(False);v.run()
        with self.assertRaisesRegex(ValueError,'PRODUCTION_PREFIX_ALREADY_ATTEMPTED'):v.run()
    def test_wrong_platform_refuses_before_callback_or_inputs(self):
        def forbidden():raise AssertionError('SOURCE_CALLBACK_MUST_NOT_RUN')
        with patch.object(P.sys,'platform','win32'):
            with self.assertRaisesRegex(ValueError,'PRODUCTION_PREFIX_FIXED_HOST'):P.from_host(None,None,forbidden)
    def test_wrong_host_refuses_before_callback_or_inputs(self):
        with patch.object(P.sys,'platform','linux'),patch.object(P.os,'getuid',return_value=0,create=True),patch.object(P.os,'geteuid',return_value=0,create=True),patch.object(P.os,'getgid',return_value=0,create=True),patch.object(P.os,'getegid',return_value=0,create=True),patch.object(P.socket,'gethostname',return_value='local-fixture'):
            with self.assertRaisesRegex(ValueError,'PRODUCTION_PREFIX_FIXED_HOST'):P.from_host(None,None,lambda:True)
    def test_generic_objects_cannot_grant_host_authority(self):
        with self.assertRaisesRegex(ValueError,'PRODUCTION_PREFIX_ADAPTER_TYPES'):
            P.MaintenancePrefix(None,None,None,None,1000,1000,lambda:True)

if __name__=='__main__':unittest.main()
