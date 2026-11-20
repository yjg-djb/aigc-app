import copy
import unittest
from pathlib import Path
from unittest.mock import patch

import execution_bundle as E
import retained_0148 as R


class PredecessorTests(unittest.TestCase):
    def setUp(self):
        self.op = '632b75da-ce3b-445b-ba29-997f7261b0e2'
        self.value = dict(format='ido-0149-restored-predecessor-v1', operationId=self.op,
                          sourceBundle='1'*64, handoffSha256='2'*64, oldTemplate='3'*64)

    def test_explicit_canonical_binding(self):
        self.assertEqual(R.binding(E.canonical(self.value)), self.value)
        for name in self.value:
            with self.subTest(name=name):
                value = self.value.copy()
                del value[name]
                with self.assertRaises(ValueError):
                    R.binding(E.canonical(value))

    def test_old_operation_cannot_be_its_own_successor(self):
        previous = R.Handoff(E.canonical(self.value))
        with self.assertRaisesRegex(ValueError,'SELF_SUCCESSION'):
            previous.verify(self.op)

    def test_old_fence_and_unexpected_directives_remain_distinguishable(self):
        name='certbot.timer'
        path=Path('/etc/systemd/system/certbot.timer.d/old.conf')
        marker=Path('/var/lib/previous/active')
        fenced = R.InheritedFences.__new__(R.InheritedFences)
        fenced.paths={name:path}
        fenced.marker,fenced.marker_raw,fenced.overlay=marker,b'active',b'old'
        fenced.successor=self.op
        condition=['ConditionPathExists',False,True,str(marker)]
        unknown=['ConditionPathExists',False,False,'/unrelated']
        observed=dict(DropInPaths=[str(path),'/different.conf'],Conditions=[condition,unknown],
                      RefuseManualStart=True)
        raw=copy.deepcopy(observed)
        with patch.object(E,'read',side_effect=lambda p,*a,**kw: {path:b'old',marker:b'active'}[p]):
            checked=fenced.checked_configuration(lambda _:observed,name)
            self.assertEqual(checked,dict(DropInPaths=['/different.conf'],Conditions=[unknown],RefuseManualStart=False))
            self.assertEqual(observed,raw)
            new=str(path.with_name('zz-ido-maintenance-'+self.op+'.conf'))
            observed['DropInPaths'].append(new)
            self.assertTrue(fenced.checked_configuration(lambda _:observed,name)['RefuseManualStart'])
            observed['Conditions'].remove(condition)
            with self.assertRaisesRegex(ValueError,'NOT_LOADED'):
                fenced.checked_configuration(lambda _:observed,name)

    def test_bytes_changed_even_with_same_manager_view(self):
        fenced=R.InheritedFences.__new__(R.InheritedFences)
        path=Path('/etc/systemd/system/certbot.timer.d/old.conf')
        fenced.paths={'certbot.timer':path}
        fenced.marker=Path('/var/lib/previous/active')
        fenced.overlay=b'expected'
        with patch.object(E,'read',return_value=b'wrong'),self.assertRaisesRegex(ValueError,'FENCE_CHANGED'):
            fenced.checked_configuration(lambda _: {}, 'certbot.timer')
