"""Local deployment contracts. Live systemd/provider acceptance is separate."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import types
import unittest

ROOT=Path(__file__).resolve().parents[2]
def load(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/'ops/management'/f'{name}.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

class ManagedModels(unittest.TestCase):
    def test_contract_repair_matches_source_and_launcher_pin_without_image_changes(self):
        d=load('derive-managed-model-contract-repair');root=ROOT/'.tmp/managed-system-models-20260923-v2/runtime'
        result=d.derive(lambda n:(root/n).read_bytes())
        t=json.loads(result['runtime/linux-runtime-template.json']);api=t['compose']['services']['api']
        name='release/34bcd68236c945dcaa6c181b1d505867/designer-deployment-contract.json'
        b=result[name];c=json.loads(b)
        self.assertEqual(c['sourceCommit'],api['environment']['APP_RELEASE_SHA'])
        self.assertEqual(json.loads(result['ai-deployment-manifest.json'])['apiSourceCommit'],c['sourceCommit'])
        self.assertEqual(hashlib.sha256(b).hexdigest(),api['environment']['DESIGNER_DEPLOYMENT_CONTRACT_SHA256'])
        self.assertEqual(next(x for x in t['launchers'] if x['name']=='designer-deployment-contract.json'),dict(name='designer-deployment-contract.json',bytes=len(b),sha256=hashlib.sha256(b).hexdigest()))
        self.assertEqual(api['image'],d.API);self.assertEqual(t['compose']['services']['agent']['image'],d.AGENT)

    def test_runtime_only_changes_api_source_identity_and_directory(self):
        d=load('derive-managed-system-models');root=ROOT/'.tmp/ai-agent-repair-20260923-v1/runtime'
        result=d.derive(lambda name:(root/name).read_bytes())
        old=json.loads((root/'runtime/linux-runtime-template.json').read_bytes().replace(d.BEFORE.encode(),d.AFTER.encode()))
        new=json.loads(result['runtime/linux-runtime-template.json'])
        self.assertEqual(new['compose']['services']['agent']['image'],d.AGENT)
        self.assertEqual(new['compose']['services']['api']['image'],d.API)
        self.assertEqual(new['compose']['services']['api']['environment']['APP_RELEASE_SHA'],d.SOURCE)
        new['compose']['services']['api']['image']=old['compose']['services']['api']['image']
        new['compose']['services']['api']['environment']['APP_RELEASE_SHA']=old['compose']['services']['api']['environment']['APP_RELEASE_SHA']
        self.assertEqual(new,old);self.assertEqual(len(result),90)
        self.assertEqual(result['operations/ai-digital-model-v1.png'],(root/'operations/ai-digital-model-v1.png').read_bytes())

    def test_installation_requires_exact_sql_and_immutable_source_digest(self):
        h=load('managed-system-models-host');body='SELECT 1;'
        delivery=dict(schemaSql=body,schemaChecksum=hashlib.sha256(body.encode()).hexdigest(),ledger=[])
        sql=h.installation_sql(delivery,'a'*64)
        self.assertIn('BEGIN;',sql);self.assertIn('COMMIT;',sql)
        self.assertIn('MANAGED_MODEL_LEDGER_CHANGED',sql);self.assertIn('MANAGED_MODEL_SOURCE_CHANGED',sql)
        with self.assertRaises(ValueError):h.installation_sql({**delivery,'schemaSql':body+' SELECT 2;'},'a'*64)
        with self.assertRaises(ValueError):h.installation_sql(delivery,"'"*64)

    def test_failed_import_does_not_stop_the_already_recovered_service(self):
        h=load('managed-system-models-host')
        class Parent:
            def apply(self,authorize):self.online=True
        ops=types.SimpleNamespace(host_class=lambda base:Parent)
        delivery=dict(runtimeManifest='after',beforeTemplate='before',afterTemplate='after',scope={'maintenanceId':'new'})
        cls=h.host_class(None,ops,types.SimpleNamespace(BEFORE='before',AFTER='after',PARENT='parent'),delivery)
        host=cls();records=[];host.record=lambda name,value:records.append((name,value))
        def failed():raise ValueError('explicit fixture: paid response unknown')
        host.import_model=failed
        result=host.apply(lambda scope:True)
        self.assertTrue(host.online);self.assertFalse(result['automaticRetry']);self.assertFalse(result['displayAccepted'])
        self.assertEqual(records[0][0],'model-import-unconfirmed')

    def test_activation_does_not_retry_persisted_dispatch(self):
        h=load('managed-system-models-host')
        ops=types.SimpleNamespace(host_class=lambda base:object)
        delivery=dict(runtimeManifest='after',beforeTemplate='before',afterTemplate='after',scope={'maintenanceId':'new'})
        cls=h.host_class(None,ops,types.SimpleNamespace(BEFORE='before',AFTER='after',PARENT='parent'),delivery)
        host=cls();host.inspect_activation=lambda:True
        with tempfile.TemporaryDirectory() as directory:
            host.folder=Path(directory);(host.folder/'schema-dispatch.json').write_text('{}')
            host.query=lambda *a,**k:self.fail('a persisted claim must not dispatch SQL')
            with self.assertRaises(ValueError):host.activate()

    def test_actual_parent_lifecycle_only_imports_after_reopen(self):
        # Actual production apply implementations; external lifecycle boundaries
        # are explicit fixtures here. Real SQL/image readback is checked separately.
        h=load('managed-system-models-host');ops=load('ai-operations-host')
        delivery=dict(runtimeManifest='after',beforeTemplate='before',afterTemplate='after',scope={'maintenanceId':'new'})
        cls=h.host_class(types.SimpleNamespace(Switch=object),ops,types.SimpleNamespace(BEFORE='before',AFTER='after',PARENT='parent'),delivery)
        host=cls.__new__(cls);calls=[];host.scope=delivery['scope'];host.resources=None;host.initial_raw=b'original'
        host.clock=types.SimpleNamespace(clock=lambda:dict(wall=1))
        host.reader=types.SimpleNamespace(read=lambda:dict(status='ready'))
        host.C=types.SimpleNamespace(fsync_directory=lambda path:None)
        host.health=types.SimpleNamespace(verify_ready=lambda *args:True)
        host.units=types.SimpleNamespace(UNITS=('fixed-main','fixed-recovery'))
        for method in ('check','close_gates','live_database','stopped_writers','prepare_databases','activate','retire','select','start','reopen'):
            setattr(host,method,lambda *args,name=method:calls.append(name))
        host.guard=lambda *args:True;host.record=lambda *args:None
        host.systemctl=lambda *args,**kwargs:calls.append('stop')
        host.safe_failure=lambda:calls.append('safe_failure')
        def imported():
            self.assertEqual(calls[-1],'reopen');calls.append('import')
            return dict(status='model-imported')
        host.import_model=imported
        with tempfile.TemporaryDirectory() as directory:
            host.folder=Path(directory)/'operation'
            result=host.apply(lambda scope:scope==host.scope)
        self.assertEqual(calls,['check','close_gates','live_database','stop','stopped_writers',
            'prepare_databases','activate','retire','select','start','reopen','import'])
        self.assertEqual(result['status'],'managed-models-live');self.assertFalse(result['displayAccepted'])

if __name__=='__main__':unittest.main()
