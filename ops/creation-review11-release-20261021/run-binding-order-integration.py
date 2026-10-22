"""Validate narrow binding-order normalization using real sealed modules and fake host I/O."""
import base64
import contextlib
import copy
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
IMAGE = 'sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c'
PRIVATE = 'PRIVATE_RECORD_KEY_ID_URL_OR_VALUE_MUST_NOT_ESCAPE'


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def execute(raw):
    ns = {'__name__': 'unknown_integration_fixture'}
    exec(compile(raw, 'held-integration-source', 'exec'), ns)
    return ns


def messages(text):
    output, decoder = [], json.JSONDecoder()
    while text.strip():
        text = text.lstrip()
        value, used = decoder.raw_decode(text)
        output.append(value)
        text = text[used:]
    return output


def inside():
    sys.path.insert(0, '/repo/ops/review11')
    import test_process_entry_integration as integration
    import test_compatibility_composition_paths as shapes
    import test_rollback_composition as contracts
    raw = Path('/sealed.py').read_bytes()
    diagnostic_raw = Path('/diagnostic.py').read_bytes()
    observer_raw = Path('/observer.py').read_bytes()
    summary_raw = Path('/summary.py').read_bytes()
    binding_raw = Path('/binding.py').read_bytes()
    exporter_raw = Path('/exporter.py').read_bytes()
    exporter = {'__name__': 'unknown_delivery_exporter', '__file__': '/repo/ops/review11/prepare-unknown-diagnostic.py'}
    exec(compile(exporter_raw, 'held-exporter', 'exec'), exporter)
    bundled = exporter['assemble'](observer_raw, summary_raw, binding_raw)
    observer = execute(bundled)
    assert pin(raw) == {'bytes':observer['V3_SIZE'], 'sha256':observer['V3_SHA']}
    assert pin(diagnostic_raw) == {'bytes':observer['DIAG_SIZE'], 'sha256':observer['DIAG_SHA']}
    sealed = execute(raw)
    worker_raw = base64.b64decode(sealed['PACK']['files']['process-scan-worker.py']['data'], validate=True)
    worker = execute(worker_raw)
    TABLE = 'ai_designer_generations'

    def fixture_rows():
        body = shapes.wrapped()
        body['creative_agent']['image']['composition'] = contracts.command('数码直喷')
        body['creative_agent']['creative']['text'] = PRIVATE
        row = {'snapshot': {'template': {}, 'attributes': {}, 'design': {},
                'command': {'id':PRIVATE, 'agent':'creative', 'projectId':PRIVATE,
                    'expectedPriceVersion':'v1','input':body,'fingerprint':'a'*64},
                'referenceCatalog':None,'referenceMaterialIds':[]}}
        absent = copy.deepcopy(row)
        absent['snapshot']['command']['input']['creative_agent'].pop('image')
        missing = copy.deepcopy(row)
        missing['snapshot']['command'].pop('fingerprint')
        extra = copy.deepcopy(row)
        extra['snapshot']['command'][PRIVATE] = PRIVATE
        agent = copy.deepcopy(row)
        agent['snapshot']['command']['agent'] = 'display'
        domain_unknown = copy.deepcopy(row)
        domain_unknown['snapshot']['command']['input']['creative_agent']['image']['composition'][PRIVATE] = PRIVATE
        return [row, absent, missing, extra, agent, domain_unknown]

    class Host(integration.FakeHost):
        def __init__(self, case, rows, binding_event=None):
            super().__init__(case)
            self.rows = copy.deepcopy(rows)
            self.snapshot = None
            self.classification = None
            self.post_binding_changed = False
            self.binding_event = binding_event
            self.binding_samples = 0
            self.binding_event_applied = False
            self.file_bytes_changed = False

        def run(self, guard, args, data=b'', timeout=20, limit=131072):
            result = super().run(guard, args, data=data, timeout=timeout, limit=limit)
            if args[0] == 'inspect' and args[-1] not in self.created:
                if args[2] == 'container':
                    self.binding_samples += 1
                if self.binding_event is not None:
                    when, group, change = self.binding_event
                    if self.binding_samples == when and args[2] == group:
                        value = json.loads(result)
                        if change in ('mounts-order', 'both-order'):
                            value['mounts'].reverse()
                        if change in ('configured-order', 'both-order'):
                            value['configuredMounts'].reverse()
                        if change == 'restart':
                            value['restartCount'] += 1
                        elif change == 'started':
                            value['started'] = '2026-10-22T00:00:00Z'
                        elif change == 'network-address':
                            next(iter(value['networks'].values()))['IPAddress'] = '192.0.2.123'
                        elif change == 'mount-extra-property':
                            value['mounts'][0]['Mode'] = PRIVATE
                        elif change == 'configured-readonly':
                            value['configuredMounts'][0]['ReadOnly'] = not value['configuredMounts'][0].get('ReadOnly', False)
                        elif change == 'duplicate-destination':
                            value['mounts'][1]['Destination'] = value['mounts'][0]['Destination']
                        elif change == 'volume-created':
                            value['created'] = '2026-10-22T00:00:00Z'
                        elif change == 'network-extra-property':
                            value[PRIVATE] = PRIVATE
                        self.binding_event_applied = True
                        result = self.namespace['canonical'](value)
            if args[0] == 'exec' and self.case != 'projection-refused':
                outer = json.loads(result)
                projection = outer['process']
                projection['snapshot']['tables'][TABLE] = {'totalRows':len(self.rows), 'rows':copy.deepcopy(self.rows)}
                projection['enumeration'][TABLE] = {'totalRows':len(self.rows), 'selectedRows':len(self.rows)}
                self.snapshot = copy.deepcopy(projection['snapshot'])
                result = self.namespace['canonical'](outer)
            if self.case == 'postbinding' and len(self.started) == 3 and args[0] == 'inspect' and args[2] == 'container' and args[-1] not in self.created:
                value = json.loads(result)
                value['restartCount'] += 1
                self.post_binding_changed = True
                result = self.namespace['canonical'](value)
            return result

        def bounded_start(self, ns, guard, identifier, packet):
            result = super().bounded_start(ns, guard, identifier, packet)
            if self.created[identifier]['mode'] == 'scan':
                payload = json.loads(packet)['payload']
                # Real pinned Python projector and old/new schema classifier; only
                # process/container I/O is fake. Zone tables are intentionally empty.
                self.classification = worker['scan'](payload['snapshot'], payload['rawZoneVerdicts'])
                result = ns['canonical'](self.classification)
                if self.case in ('state-bytes','template-bytes'):
                    key='STATE' if self.case=='state-bytes' else 'TEMPLATE'
                    self.guard.data[ns[key]] += b'\n'
                    self.file_bytes_changed = True
            return result

    def run(case='success', summary_change=None, observed=True, wrong_host=False, rows=None, binding_event=None):
        entry, diagnostic, summary = execute(raw), execute(diagnostic_raw), observer['load_summary']()
        binding = observer['load_binding']()
        host = Host(case, fixture_rows() if rows is None else rows, binding_event)
        original_module = entry['module']
        def module(source, name):
            loaded = original_module(source, name)
            if name == 'review11_gates':
                original_load = loaded.load_base
                def load_base(held):
                    ns = host.install(original_load(held))
                    ns['Snapshot'] = lambda: contextlib.nullcontext(host.guard)
                    return ns
                loaded.load_base = load_base
            return loaded
        entry['module'] = module
        original_instrument = diagnostic['instrument']
        def instrument(value, report):
            original_instrument(value, report)
            configure = value['configure']
            def configured(pack):
                ns = configure(pack)
                sys.modules['review11_transport'].bounded_start = host.bounded_start
                return ns
            value['configure'] = configured
        diagnostic['instrument'] = instrument
        if summary_change:
            original_summary = summary['summarize']
            def summarize(snapshot, report, source):
                altered = copy.deepcopy(report)
                summary_change(altered)
                return original_summary(snapshot, altered, source)
            summary['summarize'] = summarize
        output = io.StringIO()
        with patch('sys.argv',['check']), patch('socket.gethostname',return_value='wrong-host' if wrong_host else 'ido-staging-app-01'), contextlib.redirect_stdout(output):
            returned = observer['observe'](entry, diagnostic, summary, binding) if observed else diagnostic['diagnose'](entry)
        text = output.getvalue()
        assert PRIVATE not in text
        assert host.rows == (fixture_rows() if rows is None else rows)
        assert set(host.created) == set(host.removed)
        return returned, messages(text), host, (entry, diagnostic, summary, binding)

    class IntegrationTests(unittest.TestCase):
        def test_actual_exporter_embeds_exact_helper_and_rejects_pin_mismatch(self):
            self.assertEqual(exporter['assemble'](observer_raw, summary_raw, binding_raw), bundled)
            held = observer['SUMMARY_SOURCE']
            self.assertEqual(pin(base64.b64decode(held['data'],validate=True)), pin(summary_raw))
            self.assertEqual(observer['load_summary']()['SOURCE_SHA'], observer['PROJECTOR_SHA'])
            for key, value in (('bytes',len(summary_raw)+1),('sha256','0'*64),('data','invalid!')):
                damaged=execute(bundled)
                damaged['SUMMARY_SOURCE'][key]=value
                with self.assertRaises(Exception):
                    damaged['load_summary']()
            with self.assertRaisesRegex(ValueError,'TEMPLATE_MARKER'):
                exporter['assemble'](observer_raw.replace(b'SUMMARY_SOURCE = None',b'SUMMARY_SOURCE = {}'),summary_raw,binding_raw)
            held_binding = observer['BINDING_SOURCE']
            self.assertEqual(pin(base64.b64decode(held_binding['data'],validate=True)),pin(binding_raw))
            for key, value in (('bytes',len(binding_raw)+1),('sha256','0'*64),('data','invalid!')):
                damaged=execute(bundled)
                damaged['BINDING_SOURCE'][key]=value
                with self.assertRaises(Exception):
                    damaged['load_binding']()
            command=exporter['command'](bundled)
            self.assertIn(str(len(bundled)).encode(),command)
            self.assertIn(hashlib.sha256(bundled).hexdigest().encode(),command)
            body=command.split(b"<<'IDO_REVIEW11_UNKNOWN_REASONS_V2'\n",1)[1].rsplit(b'IDO_REVIEW11_UNKNOWN_REASONS_V2\n',1)[0]
            compile(body,'sealed-launcher-body','exec')

        def test_original_authoritative_receipt_unchanged_and_same_snapshot_once(self):
            plain_code, plain, base_host, _ = run(observed=False)
            code, outputs, host, _ = run()
            self.assertEqual((plain_code,code),(0,0))
            baseline_receipt, normalized_receipt = copy.deepcopy(plain[0]), copy.deepcopy(outputs[0])
            baseline_receipt.pop('databaseBindingSha256')
            normalized_receipt.pop('databaseBindingSha256')
            self.assertEqual(normalized_receipt.pop('databaseBindingFormat'),'ido-review11-validated-mount-order-v1')
            self.assertEqual(baseline_receipt, normalized_receipt)
            self.assertEqual(host.classification, base_host.classification)
            self.assertEqual(host.started,['extract-zones','node','scan'])
            self.assertEqual(len(host.created),3)
            self.assertEqual(sum(name=='exec' for name,_ in host.calls),1)
            self.assertEqual(host.snapshot, base_host.snapshot)
            final = outputs[-1]
            self.assertEqual(final['status'],'GENERATION_UNKNOWN_REASONS_OBSERVED')
            self.assertTrue(final['originalClassificationUnchanged'])
            self.assertTrue(final['postClassificationBindingsRechecked'])
            self.assertFalse(final['rolloutReady'])
            projection = final['generationProjection']
            self.assertEqual((projection['rows'],projection['present'],projection['absent'],projection['unknown']), (6,2,1,3))
            self.assertEqual(projection['valuesClassified'],2)
            self.assertEqual(projection['classifierUnknownRows'],1)
            self.assertIn('PROCESS_UNKNOWN', outputs[0]['blockerCodes'])
            self.assertEqual(outputs[0]['processScan']['tables'][TABLE]['unknown'],4)
            self.assertFalse(outputs[0]['addedProcessRollbackCompatibleOnlyAtSnapshot'])
            self.assertEqual(len(outputs[-1]['bindingObservations']),3)
            self.assertEqual(outputs[-1]['bindingComparisonFormat'],'ido-review11-validated-mount-order-v1')

        def test_second_and_third_binding_order_only_passes_original_refuses(self):
            _, baseline, base_host, _ = run()
            for sample in (2,3):
                for change in ('mounts-order','configured-order','both-order'):
                    with self.subTest(sample=sample,change=change):
                        event=(sample,'container',change)
                        old_code, old_outputs, old_host, _ = run(observed=False,binding_event=event)
                        self.assertEqual(old_code,1)
                        self.assertTrue(old_host.binding_event_applied)
                        self.assertIn('BINDING_CHANGED',old_outputs[0]['code'])
                        code, outputs, host, _ = run(binding_event=event)
                        self.assertEqual(code,0)
                        self.assertTrue(host.binding_event_applied)
                        self.assertEqual(host.classification,base_host.classification)
                        self.assertEqual(outputs[0],baseline[0])
                        self.assertEqual(outputs[-1]['generationProjection'],baseline[-1]['generationProjection'])
                        self.assertEqual(outputs[-1]['status'],'GENERATION_UNKNOWN_REASONS_OBSERVED')
                        self.assertEqual(len(outputs[-1]['bindingObservations']),3)
                        detail=outputs[-1]['bindingObservations'][sample-1]
                        self.assertFalse(detail['normalizedChanged'])
                        self.assertFalse(detail['normalizedUnknownFieldChanged'])
                        self.assertEqual(detail['normalizedChangedFields'],[])
                        self.assertEqual(detail['listOrderOnly']['mounts'],change in ('mounts-order','both-order'))
                        self.assertEqual(detail['listOrderOnly']['configuredMounts'],change in ('configured-order','both-order'))
                        self.assertEqual(len(host.created),3)
                        self.assertEqual(sum(name=='exec' for name,_ in host.calls),1)

        def test_true_metadata_drift_still_refuses_before_or_after_workers(self):
            changes=(('container','restart'),('container','started'),('container','network-address'),
                     ('container','mount-extra-property'),('volume','volume-created'),('network','network-extra-property'))
            for sample in (2,3):
                for group,change in changes:
                    with self.subTest(sample=sample,change=change):
                        code,outputs,host,_=run(binding_event=(sample,group,change))
                        self.assertEqual(code,1)
                        self.assertTrue(host.binding_event_applied)
                        self.assertIn('BINDING_CHANGED',outputs[0]['code'])
                        self.assertEqual(outputs[-1]['status'],'GENERATION_UNKNOWN_REASONS_UNAVAILABLE')
                        self.assertNotIn('generationProjection',outputs[-1])
                        self.assertEqual(len(host.created),0 if sample==2 else 3)
                        self.assertFalse(outputs[-1]['postClassificationBindingsRechecked'])
                        detail=outputs[-1]['bindingObservations'][sample-1]
                        self.assertTrue(detail['normalizedChanged'])
                        if change=='network-extra-property':
                            self.assertTrue(detail['normalizedUnknownFieldChanged'])
                        else:
                            self.assertTrue(detail['normalizedChangedFields'])

        def test_reversed_initial_baseline_has_same_normalized_digest(self):
            _,baseline,base_host,_=run()
            for change in ('mounts-order','configured-order','both-order'):
                with self.subTest(change=change):
                    event=(1,'container',change)
                    old_code,_,old_host,_=run(observed=False,binding_event=event)
                    self.assertEqual(old_code,1)
                    self.assertTrue(old_host.binding_event_applied)
                    code,outputs,host,_=run(binding_event=event)
                    self.assertEqual(code,0)
                    self.assertEqual(outputs[0],baseline[0])
                    self.assertEqual(host.classification,base_host.classification)
                    self.assertEqual(outputs[-1]['generationProjection'],baseline[-1]['generationProjection'])
                    for detail in outputs[-1]['bindingObservations'][1:]:
                        self.assertFalse(detail['normalizedChanged'])
                        self.assertEqual(detail['normalizedChangedFields'],[])
                        self.assertFalse(detail['normalizedUnknownFieldChanged'])
                        self.assertEqual(detail['listOrderOnly']['mounts'],change in ('mounts-order','both-order'))
                        self.assertEqual(detail['listOrderOnly']['configuredMounts'],change in ('configured-order','both-order'))

        def test_postclassification_state_or_template_bytes_refuse_before_final_binding(self):
            for case in ('state-bytes','template-bytes'):
                with self.subTest(case=case):
                    code,outputs,host,_=run(case)
                    self.assertEqual(code,1)
                    self.assertTrue(host.file_bytes_changed)
                    self.assertEqual(len(host.created),3)
                    self.assertEqual(outputs[0]['code'],'REVIEW11_DATABASE_PROCESS_BINDING_CHANGED')
                    self.assertEqual(outputs[-1]['status'],'GENERATION_UNKNOWN_REASONS_UNAVAILABLE')
                    self.assertNotIn('generationProjection',outputs[-1])
                    # File-byte hash guard rejects before the final binding call.
                    self.assertEqual(len(outputs[-1]['bindingObservations']),2)
                    detail=outputs[-1]['bindingObservations'][1]
                    self.assertFalse(detail['normalizedChanged'])
                    self.assertEqual(detail['normalizedChangedFields'],[])
                    self.assertFalse(outputs[-1]['postClassificationBindingsRechecked'])

        def test_original_mount_validation_still_runs_before_normalization(self):
            for change in ('configured-readonly','duplicate-destination'):
                for sample in (2,3):
                    with self.subTest(sample=sample,change=change):
                        code,outputs,host,_=run(binding_event=(sample,'container',change))
                        self.assertEqual(code,1)
                        self.assertTrue(host.binding_event_applied)
                        self.assertIn('MOUNTS',outputs[0]['code'])
                        self.assertNotIn('generationProjection',outputs[-1])

        def test_postbinding_failure_suppresses_pending_summary(self):
            code, outputs, host, _ = run('postbinding')
            self.assertEqual(code,1)
            self.assertTrue(host.post_binding_changed)
            self.assertEqual(len(host.created),3)
            self.assertEqual(outputs[0]['code'],'REVIEW11_DATABASE_PROCESS_BINDING_CHANGED')
            self.assertEqual(outputs[-1]['status'],'GENERATION_UNKNOWN_REASONS_UNAVAILABLE')
            self.assertNotIn('generationProjection',outputs[-1])
            self.assertFalse(outputs[-1]['postClassificationBindingsRechecked'])

        def test_worker_failure_keeps_original_refusal_and_cleanup(self):
            original_code, original, _, _ = run('node-proof',observed=False)
            code, outputs, host, _ = run('node-proof')
            self.assertEqual(code,original_code)
            self.assertEqual(outputs[0],original[0])
            self.assertEqual(len(host.created),2)
            self.assertEqual(outputs[-2]['transportCode'],'REVIEW11_PROCESS_TRANSPORT_NODE_RESULT')
            self.assertNotIn('generationProjection',outputs[-1])

        def test_projection_refusal_never_runs_workers_or_summary(self):
            code, outputs, host, _ = run('projection-refused')
            self.assertEqual(code,1)
            self.assertFalse(host.created)
            self.assertNotIn('generationProjection',outputs[-1])

        def test_wrong_host_refuses_before_query(self):
            code, outputs, host, _ = run(wrong_host=True)
            self.assertEqual(code,1)
            self.assertFalse(host.calls)
            self.assertNotIn('generationProjection',outputs[-1])

        def test_summary_digest_mismatch_refuses_without_new_receipt(self):
            code, outputs, host, _ = run(summary_change=lambda report: report.update(snapshotSha256='0'*64))
            self.assertEqual(code,1)
            self.assertEqual(len(host.created),3)
            self.assertEqual(outputs[0]['code'],'REVIEW11_DATABASE_PROCESS_CLASSIFIER_FAILED')
            self.assertNotIn('generationProjection',outputs[-1])

        def test_summary_count_mismatch_refuses_without_new_receipt(self):
            code, outputs, host, _ = run(summary_change=lambda report: report['tables'][TABLE].update(valuesClassified=0))
            self.assertEqual(code,1)
            self.assertEqual(len(host.created),3)
            self.assertNotIn('generationProjection',outputs[-1])

        def test_empty_generation_scope_is_valid_and_preserves_output(self):
            code, outputs, _, _ = run(rows=[])
            self.assertEqual(code,0)
            final=outputs[-1]['generationProjection']
            self.assertEqual((final['rows'],final['unknown'],final['classifierUnknownRows']),(0,0,0))
            self.assertEqual(final['unknownReasonCounts'],{})

        def test_second_early_refusal_does_not_publish_prior_pending(self):
            code, _, host, held = run()
            self.assertEqual(code,0)
            entry, diagnostic, summary, binding = held
            previous_queries=sum(name=='exec' for name,_ in host.calls)
            output=io.StringIO()
            with patch('sys.argv',['check']),patch('socket.gethostname',return_value='wrong-host'),contextlib.redirect_stdout(output):
                returned=observer['observe'](entry,diagnostic,summary,binding)
            self.assertEqual(returned,1)
            self.assertEqual(sum(name=='exec' for name,_ in host.calls),previous_queries)
            self.assertNotIn('generationProjection',messages(output.getvalue())[-1])
            self.assertNotIn(PRIVATE,output.getvalue())

    log=io.StringIO()
    result=unittest.TextTestRunner(stream=log,verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(IntegrationTests))
    if not result.wasSuccessful():
        print(log.getvalue())
        raise SystemExit(1)
    print(json.dumps({'status':'passed','testsRun':result.testsRun,'failures':0,'errors':0,'skipped':len(result.skipped),
        'observer':pin(observer_raw),'summary':pin(summary_raw),'sealedV3':pin(raw),'diagnostic':pin(diagnostic_raw),
        'binding':pin(binding_raw),'orderOnlyCases':9,'realMetadataDriftCases':12,'invalidMountCases':4,'postClassificationFileDriftCases':2,
        'exporter':pin(exporter_raw),'assembledDiagnostic':pin(bundled),'embeddedHelperLoadedAndValidated':True,
        'worker':pin(worker_raw),'sameSnapshotSingleSyntheticQuery':True,'authoritativeClassificationUnchangedOnSuccess':True,
        'bindingHashVersionedSeparately':True,'originalRejectsOrderOnlyCasesNewWrapperAccepts':True,
        'postBindingFailureSuppressesSummary':True,'workerFailureCleanupPreserved':True,
        'mismatchSuppressesSummary':True,'pendingSummaryNotReusedAfterEarlyRefusal':True,
        'realPinnedPythonProjectorAndSchemas':True,'fakeHostAndWorkerIO':True,
        'rawSyntheticSentinelAbsent':True}))


def outside():
    repo=Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013')
    fixtures=HERE.parent/'release11-database/composition-fixtures'
    components=HERE.parent/'release11-key-compat/package-test-proof'
    ops=repo/'ops/creation-review11-release-20261021'
    base=repo/'deliverables/creation-review11-release-20261021-database-observation-v2'
    sealed=repo/'deliverables/creation-review11-release-20261021-process-observation-v3/creation-review11-process-observation-v3.py'
    diagnostic=HERE.parent/'release11-capacity/diagnose-process-classifier.py'
    source_pins={name:pin((HERE/name).read_bytes()) for name in ('process-unknown-diagnostic-v2.py','binding-order-observation.py','prepare-unknown-diagnostic-v2.py')}
    summary=ops/'reason_summary.py'
    summary_pin=pin(summary.read_bytes())
    docker=['C:/Program Files/Docker/Docker/resources/bin/docker.exe','--host','npipe:////./pipe/dockerDesktopLinuxEngine',
        'run','--rm','--pull=never','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
        '--memory','512m','--pids-limit','64','--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=64m,mode=0700']
    for source,dest in ((ops,'/repo/ops/review11'),(base,'/repo/deliverables/creation-review11-release-20261021-database-observation-v2'),
                       (fixtures,'/proof/composition-fixtures'),(components,'/proof/process-components'),(sealed,'/sealed.py'),
                       (diagnostic,'/diagnostic.py'),(HERE/'process-unknown-diagnostic-v2.py','/observer.py'),
                       (summary,'/summary.py'),(HERE/'prepare-unknown-diagnostic-v2.py','/exporter.py'),
                       (HERE/'binding-order-observation.py','/binding.py'),
                       (Path(__file__),'/runner.py')):
        docker += ['--mount',f'type=bind,source={source},target={dest},readonly']
    docker += ['--env','REVIEW11_COMPAT_FIXTURES=/proof/composition-fixtures','--env','TMPDIR=/tmp',
               '--entrypoint','python',IMAGE,'-I','-B','/runner.py','--inside']
    ran=subprocess.run(docker,capture_output=True,timeout=150)
    if ran.returncode:
        print(ran.stdout.decode(errors='replace')); print(ran.stderr.decode(errors='replace'))
        raise SystemExit(ran.returncode)
    report=json.loads(ran.stdout)
    assert report['status']=='passed' and report['skipped']==0
    assert pin((HERE/'process-unknown-diagnostic-v2.py').read_bytes())==source_pins['process-unknown-diagnostic-v2.py']==report['observer']
    assert pin(summary.read_bytes())==summary_pin==report['summary']
    assert pin((HERE/'prepare-unknown-diagnostic-v2.py').read_bytes())==source_pins['prepare-unknown-diagnostic-v2.py']==report['exporter']
    assert pin((HERE/'binding-order-observation.py').read_bytes())==source_pins['binding-order-observation.py']==report['binding']
    report.update(runner=pin(Path(__file__).read_bytes()),localPythonImage=IMAGE,
        serverAccessed=False,databaseAccessed=False,productionRowsRead=False,imagePulls=0,
        network='none',rolloutReady=False,
        limitations=['No production host or real database queried; fake validated query envelope supplied.',
                    'Container-control I/O is fake; pinned Python worker/projector and schemas execute locally.',
                    'Empty zone tables; no Node classifier acceptance claim.',
                    'Direct observe API tested; uploaded-file paths are not accessed.'])
    (HERE/'local-binding-order-integration-validation.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report))


if __name__=='__main__':
    inside() if '--inside' in sys.argv else outside()
