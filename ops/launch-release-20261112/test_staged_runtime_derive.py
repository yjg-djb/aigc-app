"""Pure bytes and drop-in interface tests; no effective systemd assertion."""
import copy
import ast
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import types
from pathlib import PurePosixPath
from unittest.mock import patch

HERE = Path(__file__).resolve().parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


D = load('staged_derive', HERE/'staged-runtime-derive.py')
R = load('staged_runner', HERE/'staged-runner.py')
F = load('staged_test_fixture', HERE/'staged-test-fixture.py')


class Derivation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        prepared=F.prepare(HERE,operation='2fce23b3-f571-4bbd-812e-c5928a0f6b67')
        cls.files,cls.pins=prepared['before112'],prepared['pins112']
        cls.modules,cls.module_pins=prepared['moduleBytes'],prepared['modulePins']
        cls.options,cls.output=prepared['options'],prepared['files']
        cls.prepared=prepared
        cls.after_pins = dict(manifest=D.sha(cls.output[D.MANIFEST]), template=D.sha(cls.output[D.TEMPLATE]))

    def test_exact_116_file_set_pins_and_no_parent_mutation(self):
        self.assertEqual(len(self.files),112)
        self.assertEqual(len(self.output),116)
        manifest,template=D.verify(self.output,self.after_pins,D.AFTER,116)
        self.assertFalse(manifest['stagedOwner']['standaloneActivationEnabled'])
        for name, raw in self.modules.items():self.assertEqual(self.output['runtime/'+name],raw)
        self.assertEqual(template['credentials']['directory'],'/run/credentials/'+D.MAIN)
        self.assertEqual(D.sha(self.files[D.MANIFEST]),self.pins['manifest'])

    def test_plan_bound_without_manifest_hash_cycle(self):
        plan=D.decode(self.output[D.PLAN])
        self.assertEqual(R.validate_plan(plan,self.after_pins,D.AFTER),plan)
        self.assertNotIn('manifestSha256',plan)
        self.assertEqual(plan['parentManifestSha256'],self.pins['manifest'])
        self.assertEqual(plan['credentialPaths'],D.CREDENTIALS)
        self.assertNotIn(b'BEGIN PRIVATE KEY',self.output[D.PLAN])

    def test_journal_mounts_are_api_only_and_never_copied_as_public_files(self):
        tree=ast.parse(self.output['runtime/linux-start.py'])
        function=next(node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='inspect_public_mounts')
        def require(value,code='MOUNT_REFUSED'):
            if not value:raise ValueError(code)
        scope=dict(DOCKER=types.SimpleNamespace(resource_id=lambda value:value),require=require,PurePosixPath=PurePosixPath)
        exec(compile(ast.Module(body=[function],type_ignores=[]),'generated-linux-start','exec'),scope)
        check=scope['inspect_public_mounts']
        source='/var/lib/ido-account-deletion/'+D.ID+'/journal'
        key='/etc/ido-account-deletion/'+D.ID+'/key'
        mounts=[dict(type='bind',source=src,target=target,read_only=readonly,bind={'create_host_path':False})
            for src,target,readonly in ((source,'/var/lib/ido-account-deletion/journal',False),(key,'/run/ido-account-deletion/key',True))]
        service=dict(labels={'io.ido.mobile-candidate-role':'api'},user='1000:1000',read_only=True,volumes=mounts)
        container=dict(Id='c'*64,Mounts=[dict(Type='bind',Source=m['source'],Destination=m['target'],RW=not m['read_only']) for m in mounts])
        def command(*_):raise AssertionError('Private key or mutable journal copied')
        self.assertEqual(check(command,container,service,[]),[])
        for kind in ('role','rw','target','extra','inspect','unknown-source'):
            bad=copy.deepcopy(service);observed=copy.deepcopy(container)
            if kind=='role':bad['labels']['io.ido.mobile-candidate-role']='agent'
            if kind=='rw':bad['volumes'][1]['read_only']=False
            if kind=='target':bad['volumes'][1]['target']='/tmp/key'
            if kind=='extra':bad['volumes'][1]['bind']['propagation']='shared'
            if kind=='inspect':observed['Mounts'][1]['RW']=True
            if kind=='unknown-source':bad['volumes'][1]['source']='/tmp/key'
            with self.subTest(kind=kind),self.assertRaises(ValueError):check(command,observed,bad,[])

    def test_non_db_specs_only_relocated(self):
        before=D.decode(self.files[D.TEMPLATE]);after=D.decode(self.output[D.TEMPLATE])
        self.assertEqual(after,D.decode(D.canonical(before).replace(D.BEFORE.encode(),D.AFTER.encode())))

    def test_manifest_tree_module_tamper_rejected(self):
        cases=[]
        changed=dict(self.files);changed['runtime/linux-start.py']+=b'\n';cases.append((changed,self.modules))
        changed=dict(self.files);changed['extra.py']=b'x=1';cases.append((changed,self.modules))
        modules=dict(self.modules);modules['staged-owner.py']+=b'\n';cases.append((self.files,modules))
        for files,modules in cases:
            with self.subTest(files=len(files),owner=len(modules['staged-owner.py'])):
                with self.assertRaises(ValueError):D.derive(files,self.pins,modules,self.module_pins,**self.options)

    def test_wrong_argv_source_credential_or_timeout_rejected(self):
        plan=D.decode(self.output[D.PLAN])
        for key,value in [('sourceCommit','d'*40),('credentialPaths',{'runtime':'/tmp/key'}),
            ('startupTimeoutSeconds',300),('externalControlImplemented',True),('runtimeDirectory',D.BEFORE)]:
            changed=copy.deepcopy(plan);changed[key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):R.validate_plan(changed,self.after_pins,D.AFTER)

    def test_cross_component_launcher_and_runtime_pins_cannot_be_resealed_inconsistently(self):
        for name in ('release/'+D.ID+'/service-start.sh','runtime/linux-runtime.py'):
            files=dict(self.output)
            files[name]=files[name]+b'\n' if name.endswith('.sh') else files[name].replace(self.after_pins['template'].encode(),b'f'*64)
            manifest=D.decode(files[D.MANIFEST]);manifest['files'][name]=D.pin(files[name]);files[D.MANIFEST]=D.canonical(manifest)
            pins=dict(self.after_pins,manifest=D.sha(files[D.MANIFEST]))
            with self.subTest(name=name),self.assertRaises(ValueError):D.verify(files,pins,D.AFTER,116)

    def test_late_override_resets_prior80_90_commands_and_notify_semantics(self):
        rendered=D.render_overrides(self.output,self.after_pins)
        self.assertFalse(rendered['effectiveConfigurationAuthenticated'])
        self.assertFalse(rendered['unitsInstalled'])
        self.assertFalse(rendered['systemdIntegrationVerified'])
        self.assertGreater(D.OVERRIDE,'90-current.conf')
        main=rendered['files']['/etc/systemd/system/'+D.MAIN+'.d/'+D.OVERRIDE].decode()
        recovery=rendered['files']['/etc/systemd/system/'+D.RECOVERY+'.d/'+D.OVERRIDE].decode()
        self.assertIn('ExecStart=\nExecStart=',main)
        self.assertIn('ExecStopPost=\nExecStopPost=',main)
        self.assertIn('OnFailure=\nOnFailure='+D.RECOVERY,main)
        self.assertIn('Type=exec\nNotifyAccess=main',main)
        self.assertIn('Restart=no\nWatchdogSec=300',main)
        self.assertIn('ido-alipay-signer.service',main)
        self.assertEqual(main.count('LoadCredentialEncrypted='),4)
        self.assertEqual(recovery.count('LoadCredentialEncrypted='),1)
        self.assertIn('--recover-staged '+self.after_pins['manifest'],recovery)
        self.assertNotIn('--run-db-only',recovery)
        self.assertNotIn('READY=1',main)

    def test_all_python_compiles_without_writing_cache(self):
        for name,raw in self.output.items():
            if name.endswith('.py'):compile(raw,name,'exec')

    def test_missing_historical_baseline_refuses_before_any_output(self):
        with tempfile.TemporaryDirectory(prefix='staged-source-only-',dir=HERE) as directory:
            root=Path(directory)
            with patch.object(F,'repository',return_value=root),self.assertRaisesRegex(ValueError,'BASELINE_REQUIRED'):
                F.prepare(HERE)
            self.assertEqual(list(root.iterdir()),[])

    def test_formal_ops_location_resolves_repository_without_override(self):
        environment={key:value for key,value in os.environ.items() if key!='IDO_STAGED_TEST_REPOSITORY'}
        with patch.dict(os.environ,environment,clear=True):
            self.assertEqual(F.repository(self.prepared['root']/'ops/launch-release-20261112'),self.prepared['root'])

    def test_generated_fixture_is_unique_and_binds_actual_generation_sources(self):
        with tempfile.TemporaryDirectory(prefix='staged-generated-',dir=HERE) as directory:
            run=Path(directory).resolve()
            tree=F.write_tree(self.prepared,run)
            self.assertEqual({p.relative_to(tree).as_posix() for p in tree.rglob('*') if p.is_file()},set(self.output))
            evidence=json.loads((run/'fixture-generation.json').read_bytes())
            self.assertEqual(evidence['generatedFiles'],116)
            self.assertIn('existingOps/runtime-derive.py',evidence['sourcePins'])
            self.assertIn('existingOps/journal-control.mjs',evidence['sourcePins'])
            self.assertIn('testModules/staged-test-fixture.py',evidence['sourcePins'])
            before=(tree/D.MANIFEST).read_bytes()
            with self.assertRaisesRegex(ValueError,'EXCLUSIVE_RUN'):F.write_tree(self.prepared,run)
            self.assertEqual((tree/D.MANIFEST).read_bytes(),before)


if __name__=='__main__':unittest.main(verbosity=2)
