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
        layer=R.FenceLayer.__new__(R.FenceLayer)
        layer.paths=fenced.paths
        layer.marker,layer.marker_raw,layer.overlay=marker,b'active',b'old'
        fenced.layers=(layer,)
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
        layer=R.FenceLayer.__new__(R.FenceLayer)
        layer.paths=fenced.paths
        layer.marker=Path('/var/lib/previous/active')
        layer.overlay=b'expected'
        fenced.layers=(layer,)
        with patch.object(E,'read',return_value=b'wrong'),self.assertRaisesRegex(ValueError,'FENCE_CHANGED'):
            fenced.checked_configuration(lambda _: {}, 'certbot.timer')

class TwoPredecessorTests(unittest.TestCase):
    def setUp(self):
        first = dict(format=R.SINGLE, operationId='e017b7bc-3516-4f24-a32a-931925553d91',
                     sourceBundle='a'*64, oldTemplate='f'*64)
        last = dict(first, operationId='e613ad96-4b5c-44d9-9a15-486ce7621491', sourceBundle='b'*64)
        self.rows = [first, last]
        self.meta = [list(range(8)), list(range(8,16))]
        self.records = {}
        self.work = []
        claim_path = R.CLAIM
        for row in self.rows:
            op = row['operationId']
            work = Path('/var/lib')/('ido-launch0149-execution-'+op.replace('-', ''))
            self.work.append(work)
            claim = dict(operationId=op, stateDirectory=str(work), bundleSha256=row['sourceBundle'])
            self.records[claim_path] = E.canonical(claim)
            self.records[work/'capsule.json'] = E.canonical(claim)
            self.set_intent(row, work, self.meta)
            returned = E.canonical(dict(operationId=op, status='0148-template-restored-stopped', deletionJournalRetained=True))
            self.records[work/'closed-0148-handoff-result.json'] = returned
            self.records[work/'closed-0148-cold-databases-v1.json'] = E.canonical(dict(operationId=op,
                status='0148-cold-databases-verified', handoffReceiptSha256=E.sha(returned)))
            self.records[work/'reopen-0148/ready.json'] = E.canonical(dict(operationId=op,
                status='0148-services-restored', release='0148', originalVolumesMatched=True, apiReleaseMatched=True,
                runningServices=6, healthyDatabases=2, readinessHttp=200, backgroundTimersRestarted=0))
            claim_path = work/'0149-successor-claim.json'
        self.patch = patch.object(E,'read',side_effect=lambda path,*a,**kw:self.records[path])
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def set_intent(self,row,work,meta):
        raw=E.canonical(dict(operationId=row['operationId'], sourceBundle=row['sourceBundle'], oldTemplate=row['oldTemplate'],
                             originalState=dict(executionId=R.DEPLOYMENT), journalMetadata=meta))
        self.records[work/'closed-0148-handoff-intent.json']=raw
        row['handoffSha256']=E.sha(raw)

    def load(self, rows=None):
        return R.Handoff(E.canonical(dict(format=R.PAIR, predecessors=self.rows if rows is None else rows)))

    def test_two_distinct_anchored_claims(self):
        handoff=self.load()
        self.assertEqual(handoff.verify(), self.meta)
        self.assertEqual(handoff.claim, self.work[-1]/'0149-successor-claim.json')
        for row in self.rows:
            with self.assertRaisesRegex(ValueError,'SELF_SUCCESSION'):
                handoff.verify(row['operationId'])

    def test_root_claim_cannot_be_replaced_with_the_latest(self):
        self.records[R.CLAIM]=self.records[self.work[0]/'0149-successor-claim.json']
        with self.assertRaisesRegex(ValueError,'CLAIM'):
            self.load().verify()

    def test_different_child_claim_rejected(self):
        self.records[self.work[0]/'0149-successor-claim.json']=self.records[R.CLAIM]
        with self.assertRaisesRegex(ValueError,'CLAIM'):
            self.load().verify()

    def test_wrong_intent_rejected_in_either_generation(self):
        for row in self.rows:
            pin=row['handoffSha256']
            row['handoffSha256']='0'*64
            with self.assertRaisesRegex(ValueError,'HANDOFF_DIGEST'):
                self.load().verify()
            row['handoffSha256']=pin

    def test_distinct_journal_identities_rejected_even_with_valid_pins(self):
        self.set_intent(self.rows[1],self.work[1],[self.meta[1],self.meta[0]])
        with self.assertRaisesRegex(ValueError,'PARENT_JOURNAL_METADATA'):
            self.load().verify()

    def test_reorders_duplicates_and_extra_generations_rejected(self):
        for rows in (self.rows[::-1], self.rows*2, self.rows[:1]*2):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                self.load(rows).verify()

    def test_changed_recovery_receipt_rejected(self):
        self.records[self.work[0]/'closed-0148-handoff-result.json'] += b' '
        with self.assertRaisesRegex(ValueError,'RESTORED_RECEIPTS'):
            self.load().verify()

    def test_layers_compare_one_manager_snapshot_and_keep_later_directives(self):
        name='certbot.timer'
        unitdir=R.SYSTEMD/(name+'.d')
        successor='823ab147-e698-40dc-8863-51e55a8bb48b'
        later=unitdir/('zz-ido-maintenance-'+successor+'.conf')
        layer_type=R.FenceLayer
        def layer(handoff):
            result=layer_type.__new__(layer_type)
            result.marker=handoff.work/'test-marker'
            result.paths={name:unitdir/('zz-ido-maintenance-'+handoff.operation+'.conf')}
            result.overlay=handoff.operation.encode()
            result.marker_raw=E.canonical(dict(operationId=handoff.operation))
            self.records[result.marker]=result.marker_raw
            self.records[result.paths[name]]=result.overlay
            return result
        with patch.object(R,'FenceLayer',side_effect=layer):
            fences=R.InheritedFences(self.load(),successor)
        rest=['ConditionPathExists',False,False,'/independent']
        observed=dict(DropInPaths=[str(x.paths[name]) for x in fences.layers]+[str(later),'/extra.conf'],
                      Conditions=[['ConditionPathExists',False,True,str(x.marker)] for x in fences.layers]+[rest],
                      RefuseManualStart=True)
        calls=[]
        def reader(which):
            calls.append(which)
            return observed
        result=fences.checked_configuration(reader,name)
        self.assertEqual(calls,[name])
        self.assertEqual(result,dict(DropInPaths=[str(later),'/extra.conf'],Conditions=[rest],RefuseManualStart=True))
        self.assertEqual(len(observed['DropInPaths']),4)
        for index in (0,1):
            changed=copy.deepcopy(observed)
            changed['DropInPaths'].pop(index)
            with self.assertRaisesRegex(ValueError,'OLD_FENCE_NOT_LOADED'):
                fences.checked_configuration(lambda _:changed,name)

    def test_archive_complete_and_intent_must_match_both_archived_identities(self):
        from tempfile import TemporaryDirectory
        import os
        handoff=self.load()
        with TemporaryDirectory() as folder:
            base=Path(folder).resolve()
            journal=base/'journal'; staged=base/'stage'
            suffix='.retired-'+handoff.parent.operation.replace('-','')
            ids={}
            for p in (journal,staged):
                dest=p.with_name(p.name+suffix)
                dest.mkdir(mode=0o700)
                info=dest.stat()
                ids[str(p)]=[info.st_dev,info.st_ino]
            payload=E.canonical(dict(predecessor=handoff.parent.operation,directories=ids))
            for kind in ('intent','complete'):
                self.records[handoff.work/('archive-predecessor-'+kind+'.json')]=payload
            # Verify directory identities on the target Linux filesystem.
            if os.name=='nt':
                self.skipTest('Linux directory ownership is required')
            with patch.object(R,'STAGED',staged),patch.object(R,'JOURNAL',journal):
                handoff.verify_parent_archive()
                ids[str(journal)][1]+=1
                self.records[handoff.work/'archive-predecessor-complete.json']=E.canonical(
                    dict(predecessor=handoff.parent.operation,directories=ids))
                with self.assertRaisesRegex(ValueError,'PARENT_ARCHIVE_IDENTITY'):
                    handoff.verify_parent_archive()
