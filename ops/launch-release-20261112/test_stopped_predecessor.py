"""Admission boundaries for a fresh 0149 operation succeeding an exported, stopped predecessor."""
import json
from types import SimpleNamespace
import unittest

import execution_bundle as E
import host_execution_entry as entry
import maintenance_journal as journal
import owner_unit_start
import retained_0148 as retained
import stopped_predecessor as stopped


class StoppedPredecessorTests(unittest.TestCase):
    old = 'fd93758b-1dd4-48cc-8655-6b68d6cc5d5d'
    failed = 'd3bb9aa3-11c4-4a93-83e0-de413e39c572'
    fresh = '16804dca-2847-4d23-bb0f-36f4cabc5afe'

    def setUp(self):
        self.bound = dict(format=stopped.FORMAT, operationId=self.failed, capsuleSha256='a'*64,
                          bundleSha256='b'*64, exportSha256='c'*64, executionId=retained.DEPLOYMENT,
                          stateRevision=6069)
        self.parent = E.canonical(dict(format='ido-0149-restored-predecessor-v1',
                                      operationId=self.old, sourceBundle='1'*64,
                                      handoffSha256='2'*64, oldTemplate='3'*64))
        self.lease = SimpleNamespace(execution=retained.DEPLOYMENT, expected_sha256='5'*64, revision=289)
        self.plan = dict.fromkeys(journal.COLD_HASH_FIELDS,'4'*64)
        self.plan.update(format=journal.COLD_PLAN,executionId=retained.DEPLOYMENT,operationId=self.fresh,
                         progressSha256=self.lease.expected_sha256, progressRevision=self.lease.revision,
                         sourceCommit=journal.SOURCE, expiresAt=9999999999, recoveryMode='stop-only-no-replay',
                         fromManifestSha256='6'*64,historicalTemplateSha256='7'*64,
                         predecessorOperationId=self.failed,predecessorRevision=6069)

    def test_watchdog_on_a_drained_selected_owner(self):
        configured=300000000
        for value in (0, configured):
            self.assertEqual(owner_unit_start.drained_watchdog(self.plan,configured,value),value)
        for value in (True, -1, 1, 600000000, None):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError,'LOADED_CONFIGURATION'):
                owner_unit_start.drained_watchdog(self.plan,configured,value)
        self.assertEqual(owner_unit_start.drained_watchdog({}, configured, 0),0)
        with self.assertRaisesRegex(ValueError,'LOADED_CONFIGURATION'):
            owner_unit_start.drained_watchdog({},configured,configured)

    def test_existing_entry_selects_and_separates_handoffs(self):
        self.assertIsNone(entry.previous_handoff({}))
        inputs={retained.BINDING:self.parent}
        self.assertIs(type(entry.previous_handoff(inputs)),retained.Handoff)
        inputs[stopped.BINDING]=E.canonical(self.bound)
        new=entry.previous_handoff(inputs)
        self.assertIs(type(new),stopped.StoppedHandoff)
        self.assertEqual([h.operation for h in new.history],[self.old,self.failed])
        with self.assertRaises(ValueError):
            entry.previous_handoff({stopped.BINDING:inputs[stopped.BINDING]})
        with self.assertRaises(ValueError):
            entry.previous_handoff(dict(inputs, **{stopped.BINDING:E.canonical(dict(self.bound,operationId=self.old))}))

    def test_binding_cannot_substitute_a_path_or_a_different_schema(self):
        self.assertEqual(stopped.binding(E.canonical(self.bound)),self.bound)
        for value in (dict(self.bound,operationId='../wrong'),dict(self.bound,exportSha256=''),
                      dict(self.bound,extra=True),dict(self.bound,stateRevision=True)):
            with self.subTest(value=value), self.assertRaises(ValueError):
                stopped.binding(E.canonical(value))
        with self.assertRaises(ValueError):
            stopped.binding(json.dumps(self.bound,indent=2).encode())

    def test_second_stop_requires_both_sealed_releases_to_name_the_same_ancestors(self):
        raw = E.canonical(dict(self.bound, operationId=self.fresh, stateRevision=6083, bundleSha256='7'*64))
        latest = {retained.BINDING:self.parent, stopped.BINDING:E.canonical(self.bound)}
        before = {retained.BINDING:self.parent}
        def resolve(latest_files, earlier_files, subject=raw):
            releases = {'7'*64:latest_files, self.bound['bundleSha256']:earlier_files}
            return stopped.previous_handoff(subject, self.parent, read_bundle=releases.__getitem__)
        self.assertEqual([h.operation for h in resolve(latest, before).history], [self.old,self.failed,self.fresh])
        for current, earlier in [(before,before), (latest,latest),
                                 (dict(latest, **{retained.BINDING:b'changed'}), before),
                                 (latest, {retained.BINDING:b'changed'}),
                                 (dict(latest, **{stopped.BINDING:E.canonical(dict(self.bound,stateRevision=6057))}), before)]:
            with self.assertRaisesRegex(ValueError, 'COLD_PARENT'):
                resolve(current, earlier)
        with self.assertRaisesRegex(ValueError, 'DUPLICATE_OPERATION'):
            resolve(latest, before, E.canonical(dict(json.loads(raw),operationId=self.failed)))

    def test_old_and_revision_ordered_selections_cannot_read_unrelated_unit_files(self):
        import core_control_sources as core
        names = (core.MAIN,core.RECOVERY)
        plan = self.plan
        legacy = 'zz-0149-owner.successor-'+self.fresh.replace('-','')+'.conf'
        def pins(slot):
            return {core.SYSTEMD+n+'.d/'+slot:'1'*64 for n in names}
        for slot in (legacy,owner_unit_start.selection_filename(plan)):
            selection = dict(operationId=self.fresh,main=names[0],recovery=names[1],filePins=pins(slot))
            self.assertEqual(stopped.selected_files(selection,plan),pins(slot))
            combined = dict(selection,filePins={**pins(slot), **pins(owner_unit_start.NAME)})
            paths = core.stopped_owner_paths(combined)
            self.assertEqual({p for group in paths.values() for p in group},set(combined['filePins']))
            bad = dict(combined['filePins'])
            bad.pop(next(iter(bad)))
            bad['/unrelated/unexpected.conf']='1'*64
            with self.assertRaises(ValueError):
                core.stopped_owner_paths(dict(combined,filePins=bad))
        with self.assertRaisesRegex(ValueError,'SELECTION_FILES'):
            stopped.selected_files(dict(selection,filePins=pins('unrelated.conf')),plan)

    def test_terminal_receipt_or_activation_is_incompatible(self):
        records, forbidden=stopped.record_paths(self.bound)
        self.assertEqual(records['state'].name,'state.json')
        self.assertTrue({'recovery-imported.json','recovery-accepted.json','runtime-grant.json',
                         'recovery-accept-attempt.json'}.issubset(p.name for p in forbidden))
        stopped.require_no_later_stage(forbidden,exists=lambda p:False)
        for selected in forbidden:
            with self.subTest(name=selected.name), self.assertRaisesRegex(ValueError,'LATER_STAGE'):
                stopped.require_no_later_stage(forbidden,exists=lambda p:p==selected)

    def test_cold_handoff_uses_the_stopped_state_claimed_by_the_new_owner(self):
        # In-memory journal only. Exercise the same wire formats as the two publishers.
        op = self.fresh
        plan = dict(self.plan, predecessorCapsuleSha256=self.bound['capsuleSha256'])
        state = dict(executionId=self.bound['executionId'], status='stopped', pending=None,
                     authoritySha256=plan['authoritySha256'], revision=self.bound['stateRevision'],
                     runtimeTemplateSha256=plan['fromTemplateSha256'], resources={'volume': {}})
        state_pin = journal.sha(journal.canonical(state))
        receipt = journal.canonical(dict(format='ido-0149-stopped-manifest-succession-v1',
            operationId=op, fromOperation=self.failed, predecessorCapsuleSha256=self.bound['capsuleSha256'],
            fromStateSha256=state_pin, revision=state['revision'], fromManifestSha256=plan['fromManifestSha256'],
            toManifestSha256=plan['toManifestSha256'], runtimeTemplateSha256=state['runtimeTemplateSha256'],
            volumeNames=state['resources']['volume']))
        plan.update(predecessorStateSha256=state_pin, handoffBindingSha256=journal.sha(receipt))
        events = journal.initial(plan)
        for action in journal.ACTIONS:
            for step in ('attempted', 'confirmed'):
                evidence = plan['handoffBindingSha256'] if action == 'handoff-template' else '9' * 64
                row = dict(revision=events['revision']+1, action=action, phase=step,
                           previousSha256=journal.sha(journal.canonical(events)),
                           evidenceSha256=evidence if step == 'confirmed' else None)
                events['events'].append(row)
                events['revision'] = row['revision']
        phase = dict(operationId=op, runtimeTemplateSha256=state['runtimeTemplateSha256'],
                     startClaim=dict(stateRevision=state['revision'], stateSha256=state_pin))
        prefix = dict(status='old-runtime-stopped-and-template-handed-off',
                      handoff=dict(status='handoff-confirmed', kind='adopt-stopped-manifest',
                                   previousOperationId=self.failed, operationId=op,
                                   stateRevision=state['revision'], stateWritten=False),
                      maintenance=dict(status='old-owner-stopped-awaiting-quiescence-and-handoff',
                                       stopped=dict(state=state)))
        subject = dict(self.bound, operationId=op, stateRevision=6083)
        def check(parent=self.bound, **updates):
            inputs = dict(plan=plan, events=events, succession=receipt, prefix=prefix, phase=phase)
            inputs.update(updates)
            return stopped.check_succession_preimage(subject, parent, **inputs)
        self.assertEqual(check(), state)
        for changes, reason in [
            (dict(parent=dict(self.bound, capsuleSha256='8'*64)), 'SUCCESSION_PARENT'),
            (dict(succession=receipt+b'\n'), 'SUCCESSION_RECEIPT'),
            (dict(prefix=dict(prefix, handoff=dict(prefix['handoff'], stateWritten=True))), 'SUCCESSION_PREFIX'),
            (dict(phase=dict(phase, startClaim=dict(stateRevision=6070, stateSha256=state_pin))),
             'SUCCESSION_START_CLAIM'),
            (dict(plan=dict(plan, toTemplateSha256='a'*64)), 'SUCCESSION_STATE'),
        ]:
            with self.subTest(reason=reason), self.assertRaisesRegex(ValueError, reason):
                check(**changes)

    def test_manifest_changes_and_template_stays_bound_under_the_new_operation(self):
        self.assertEqual(journal.validate_plan(self.plan,self.lease),self.plan)
        self.assertEqual(journal.historical_pins(self.plan)['template'],'7'*64)
        for key,value in [('predecessorOperationId',self.fresh),('predecessorRevision',0),
                          ('fromManifestSha256',self.plan['toManifestSha256']),
                          ('fromTemplateSha256','9'*64),('historicalTemplateSha256',self.plan['toTemplateSha256']),
                          ('predecessorCapsuleSha256',None)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                journal.validate_plan(dict(self.plan,**{key:value}),self.lease)
        self.assertNotEqual(owner_unit_start.selection_filename(self.plan),owner_unit_start.NAME)
        self.assertEqual(owner_unit_start.selection_filename(dict(format='ido-launch0149-maintenance-plan-v2')),
                         owner_unit_start.NAME)

if __name__=='__main__':
    unittest.main()
