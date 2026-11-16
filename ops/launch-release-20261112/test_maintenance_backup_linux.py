"""Actual PG dumps/encryption/isolated restores and real deletion-journal code.

Invoked by the existing UUID-isolated owner test. No production authority,
independent custody or whole release claim. Key wrapping is test-only AESGCM.
"""
import base64
import gzip
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import uuid

API_IMAGE='sha256:d4df9fab3e00817359dedaf863ae78c11995a3076e7fbc442c44cdb15f3e69c8'
LABEL='io.ido.launch0149-backup-test'

def load(path):
    spec=importlib.util.spec_from_file_location('backup_test_'+Path(path).stem,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value


def run(O,inputs,journal,config,*,active_owner=None,cleanup_later=None,after_services=None):
    for name,pin in config['backupSourcePins'].items():
        assert hashlib.sha256((Path('/backup-inputs')/name).read_bytes()).hexdigest()==pin['sha256']
    D=inputs.modules['linux-docker'];command=D.bounded_command
    assert json.loads(command(['image','inspect',API_IMAGE]))[0]['Id']==API_IMAGE
    if active_owner is not None:
        assert active_owner.inputs is inputs and active_owner.journal is journal and callable(cleanup_later)
        assert active_owner.phase.value['phase']=='db-ready'
    owner=active_owner or O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64,operation_guard=lambda _:True)
    import sys
    sys.path.insert(0,'/backup-inputs')  # exact capsule source pins verified above
    import production_business_continuation as C
    M=C.B;X=C.X
    engine_sources={n:(Path('/backup-inputs')/n).read_bytes() for n in ('daily-engine.py','backup-engine.py')}
    B=C.engine_from_sources(owner,engine_sources,{n:config['backupSourcePins'][n]['sha256'] for n in engine_sources})
    if config.get('dockerTransport'):
        B.DOCKER=config['dockerTransport']
    identifier=config['executionId'];prefix='ido-maintenance-backup-test-'+identifier
    volume=config['external']['paths']['journal'] if config.get('realServicesCase') else prefix+'-journal'
    helper=prefix+'-reader';created=False;result=None;key_refused=False;migration=None;services=None
    real_services=load('/backup-inputs/test_real_services.py') if config.get('realServicesCase') else None
    helpers={helper:(LABEL,identifier)}
    scope=owner.D.RUNTIME.render_template(identifier,journal.pin)['compose']['services']['api']['environment']['ACCOUNT_DELETION_JOURNAL_SCOPE']
    def node(program,root=False):
        return command(['run','--rm','--pull=never','--network','none','--name',helper,'--label',LABEL+'='+identifier,
            '--read-only','--user','0:0' if root else '1000:1000','--cap-drop','ALL',
            *(['--cap-add','CHOWN'] if root else []),'--security-opt','no-new-privileges',
            '--mount',('type=bind,src=' if real_services else 'type=volume,src=')+volume+',dst=/journal','--entrypoint','node',API_IMAGE,'--input-type=module','-e',program],timeout=45)
    reader="""import {readFileSync} from 'node:fs';
import {createAccountDeletionJournal} from '/app/server/storage/account-deletion-journal.ts';
const key=Buffer.from(readFileSync('/journal/key','ascii'),'base64');
try {const j=createAccountDeletionJournal({directory:'/journal/data',key,scope:SCOPE});
MODE
console.log(JSON.stringify({coverage:j.coverage(),checkpoint:await j.checkpoint()}));} finally {key.fill(0);}
""".replace('SCOPE',json.dumps(scope))
    def read_journal():return json.loads(node(reader.replace('MODE','')))
    output=Path('/var/lib/ido-mobile-candidate-v1')/'backup-test';output.mkdir(mode=0o700)
    wrap_key=secrets.token_bytes(32)
    def seal(key):
        nonce=secrets.token_bytes(12);return nonce+B.AESGCM(wrap_key).encrypt(nonce,key,b'local-test-only-key-wrap')
    def unseal(raw):return B.AESGCM(wrap_key).decrypt(raw[:12],raw[12:],b'local-test-only-key-wrap')
    try:
        if active_owner is None:owner.start()
        ids=owner.report()['databaseIds']
        for name,role in M.ROLES:
            spec=owner.plan['compose']['services'][role];env=spec['environment']
            B.SOURCES[name]=(role,env['POSTGRES_USER'],env['POSTGRES_DB'],spec['image'])
            setup="CREATE ROLE fixture_backup_reader NOLOGIN; CREATE TABLE public.fixture_rows(id int primary key, value text); INSERT INTO public.fixture_rows VALUES(1,'one'),(2,'two'); CREATE SCHEMA fixture_extra; CREATE TABLE fixture_extra.audit(id int); INSERT INTO fixture_extra.audit VALUES(3); GRANT SELECT ON public.fixture_rows TO fixture_backup_reader;"
            command(['container','exec',ids[role],'psql','-X','-v','ON_ERROR_STOP=1','-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c',setup])
        if real_services:real_services.seed(owner,B,config,helpers)
        if config.get('migrationCase') and not real_services:
            seed_name=prefix+'-seed';helpers[seed_name]=(LABEL,identifier)
            seed="""import {readFileSync} from 'node:fs';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {applyPostgresMigrations} from '/app/server/storage/postgres/migrations.ts';
import {designerOrderIntentsMigrations} from '/app/server/candidates/designer-order-intents-migrations.ts';
import {displayAccountErasureMigrations} from '/app/server/candidates/display-account-erasure-migrations.ts';
import {installDesignerGenerationSchema} from '/app/server/storage/postgres/designer-generation-schema.ts';
import {installCreativeMaterialSchema} from '/app/server/storage/postgres/creative-material-migration.ts';
import {installOutputReviewSchema} from '/app/server/storage/postgres/agent-output-review-schema.ts';
const raw=readFileSync(0),v=JSON.parse(raw);raw.fill(0);
const db=createPostgresDatabase({connectionString:v.connection,maxConnections:1});v.connection=null;
try {for(const sql of v.sql)await db.query(sql);await applyPostgresMigrations(db,designerOrderIntentsMigrations);
await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installOutputReviewSchema(db);
await applyPostgresMigrations(db,displayAccountErasureMigrations);
console.log(JSON.stringify({status:'real-0148-seeded',rows:(await db.query('select count(*)::int n from app_schema_migrations')).rows[0].n}));
}catch(e){console.log(JSON.stringify({status:'seed-failed',code:/^[A-Z0-9_]{1,100}$/.test(e.code??e.message)?e.code??e.message:'SEED_FAILED'}));}
finally {await db.close();}
"""
            credentials=owner.credentials.read_credentials(identifier);frame=credentials.frame('app-db')
            try:
                env=owner.plan['compose']['services']['app-db']['environment']
                connection='postgresql://'+env['POSTGRES_USER']+':'+bytes(frame).decode().strip()+'@127.0.0.1:5432/'+env['POSTGRES_DB']
                payload=M.canonical(dict(connection=connection,sql=[(Path('/backup-inputs')/name).read_text() for name in
                    ('0002_creative_profiles.sql','0003_durable_creative_tasks.sql','0005_model_invocation_allowances.sql')]))
                seeded=json.loads(B.command(B.DOCKER+['run','--rm','--pull=never','-i','--name',seed_name,'--label',LABEL+'='+identifier,
                    '--network','container:'+ids['app-db'],'--read-only','--user','1000:1000','--cap-drop','ALL',
                    '--security-opt','no-new-privileges','--log-driver','none','--entrypoint','node',API_IMAGE,
                    '--input-type=module','-e',seed],payload,timeout=180,limit=65536))
                assert seeded=={'status':'real-0148-seeded','rows':136},seeded
            finally:frame[:]=b'\0'*len(frame);credentials.close();connection=None;payload=None
        if not real_services:command(['volume','create','--label',LABEL+'='+identifier,volume]);created=True
        node("import fs from 'node:fs';import crypto from 'node:crypto';if(fs.readdirSync('/journal').length)throw Error('NOT_EMPTY');fs.mkdirSync('/journal/data',{mode:0o700});fs.chownSync('/journal/data',1000,1000);fs.writeFileSync('/journal/key',crypto.randomBytes(32).toString('base64'),{flag:'wx',mode:0o400});fs.chownSync('/journal/key',1000,1000);",root=True)
        baseline=json.loads(node(reader.replace('MODE','j.initializeCoverage();')))
        good=output/'good';good.mkdir(mode=0o700)
        def verify_recovery(result):
            nonlocal key_refused
            assert result['status']=='dual-backup-restored' and result['snapshotCoverageBound']
            assert result['journal']==baseline==read_journal()
            assert result['databases']['identity']['fingerprint']['tables']==2
            if config.get('migrationCase'):
                assert result['databases']['app']['fingerprint']['tables']>100
                assert 'ido_display_source_eraser_v1' in result['databases']['app']['roles']
            else:
                assert all(row['fingerprint']['tables']==2 and row['fingerprint']['rows']==3
                    and row['roles']==['fixture_backup_reader'] for row in result['databases'].values())
            assert owner.report()['databaseIds']==ids and owner.phase.value['phase']=='db-ready'
            # The actual application recovery validator accepts this binding.
            binding_check="import {assertDeletionBackupCoverage} from '/app/server/context/account-deletion-recovery.ts';const v="+json.dumps(result)+";assertDeletionBackupCoverage(v.journal.coverage,v.backupBinding,v.journal.coverage.scope);console.log('BOUND');"
            assert node(binding_check).strip()==b'BOUND'
            bad=output/'wrong-key';bad.mkdir(mode=0o700)
            try:M.backup_databases(owner,B,bad,read_journal=read_journal,seal_key=seal,unseal_key=lambda _:b'x'*32)
            except ValueError as error:assert str(error)=='MAINTENANCE_BACKUP_KEY_RECOVERY';key_refused=True
            else:raise AssertionError('Wrong recovered key accepted')
            assert set(p.name for p in bad.iterdir())=={'intent.json','key.credential'}
            assert owner.report()['databaseIds']==ids and not (bad/'receipt.json').exists()
            return True  # isolated restore/key fixture ONLY, no off-host custody
        pipeline=None
        if config.get('migrationCase'):
            source=Path('/backup-inputs/migration-control.mjs').read_bytes();calls=[]
            selected_execute=C.migration_executor(owner,B,source,config['backupSourcePins']['migration-control.mjs']['sha256'])
            for mode in ('plan','apply','check'):
                helpers['ido-launch0149-migration-'+uuid.UUID(owner.phase.operation).hex+'-'+mode]=('io.ido.launch0149.migration',owner.phase.operation)
            def transport(argv,*args,**kwargs):
                assert argv[:3]==['docker','--host','unix:///var/run/docker.sock']
                return B.command(B.DOCKER+argv[3:],*args,**kwargs)
            def execute(mode,identity,installation,plan):
                calls.append(mode)
                response=selected_execute(mode,identity,installation,plan)
                if mode=='apply' and config['migrationCase']=='lost-ack':
                    assert response['status']=='migration-result' and response['result']['status']=='migration0149-applied',response
                    raise RuntimeError('TEST_RESPONSE_LOST_AFTER_COMMIT')
                return response
            args=dict(read_journal=read_journal,authenticate_preconditions=lambda *_:True,execute=execute,installation='install-missing')
            def fixture_promote(active,receipt):
                count=len(calls)
                try:X.migrate(owner,good,**args)
                except ValueError as error:assert str(error)=='MIGRATION_ALREADY_ATTEMPTED_NO_REPLAY'
                else:raise AssertionError('Repeated migration dispatched')
                assert len(calls)==count
                return real_services.promote(active,B,config,receipt,helpers,read_journal)
            if real_services and config['realServicesCase']=='success':
                pipeline=C.BusinessContinuation(owner,B,good,read_journal=read_journal,seal_key=seal,unseal_key=unseal,
                    verify_recovery=verify_recovery,authenticate_preconditions=args['authenticate_preconditions'],
                    execute=execute,installation='install-missing',
                    promotion=fixture_promote)
            else:
                result=M.backup_databases(owner,B,good,read_journal=read_journal,seal_key=seal,unseal_key=unseal)
                verify_recovery(result)
            if config['migrationCase']=='success':
                if pipeline:
                    combined=pipeline.run();result=combined['backup'];migration=combined['migration'];services=combined['services']
                else:migration=X.migrate(owner,good,**args)
                assert migration['status']=='migration-applied-and-readback-verified' and migration['readback']['ledgerRows']==137
                assert calls==['plan','apply','check']
            else:
                try:
                    if pipeline:pipeline.run()
                    else:X.migrate(owner,good,**args)
                except X.MigrationFailure as error:
                    if pipeline:result=pipeline.backup
                    assert error.outcome=='unknown' and error.failureRecordConfirmed
                    folder=Path(error.record)
                    assert (folder/'dispatch.json').exists() and not (folder/'verified.json').exists()
                    plan=json.loads((folder/'plan.json').read_bytes())
                    checked=X.node_transport(owner,transport,API_IMAGE,source,'check',plan['identity'],'install-missing')
                    assert checked['status']=='migration-readback-verified' and checked['operationOwnershipProven'] is False
                    migration=dict(status='commit-response-loss-remains-unknown',failureRecordConfirmed=True,
                        readOnlyReadback=checked,automaticReplay=False)
                else:raise AssertionError('Lost response accepted as success')
                assert calls==['plan','apply']
            count=len(calls)
            if not pipeline or config['migrationCase']=='lost-ack':
                try:X.migrate(owner,good,**args)
                except ValueError as error:assert str(error)=='MIGRATION_ALREADY_ATTEMPTED_NO_REPLAY'
                else:raise AssertionError('Repeated migration dispatched')
            assert len(calls)==count and owner.report()['databaseIds']==ids
            if pipeline:
                try:pipeline.run()
                except ValueError as error:assert str(error)=='BUSINESS_CONTINUATION_ALREADY_ATTEMPTED_NO_REPLAY'
                else:raise AssertionError('Continuation replayed')
                assert len(calls)==count
            migration['replayRefusedBeforeDispatch']=True
            if active_owner is not None and config['migrationCase']=='lost-ack':
                error=RuntimeError('PIPELINE_MIGRATION_OUTCOME_UNKNOWN');error.migrationEvidence=migration
                raise error
            if real_services and pipeline is None:services=real_services.promote(owner,B,config,migration,helpers,read_journal)
            if after_services is not None:services=after_services(owner,B,config,result,migration,services,helpers,read_journal)
        else:
            result=M.backup_databases(owner,B,good,read_journal=read_journal,seal_key=seal,unseal_key=unseal)
            verify_recovery(result)
    finally:
        if active_owner is None:owner.close()
        def cleanup():
            # A lost maintenance grant can interrupt the engine's guarded
            # cleanup. This test-only finalizer runs after the original owner
            # stops and can remove ONLY its recorded, verified tmpfs restores.
            for intent in output.glob('*/*-restore-intent.json'):
                value=json.loads(intent.read_bytes());run=value['label'];name=value['name']
                role=intent.name.removesuffix('-restore-intent.json')
                assert role in ('app','identity') and name=='ido-management-restore-'+run+'-'+role
                remaining=command(['container','ls','-aq','--filter','name=^/'+name+'$']).strip()
                if remaining:
                    info=json.loads(command(['container','inspect',remaining.decode()]))[0]
                    B.verify_fixture(info,name,run,value['image'])
                    command(['container','rm','-f',remaining.decode()])
                assert not command(['container','ls','-aq','--filter','name=^/'+name+'$']).strip()
            for name,(label,value) in helpers.items():
                remaining=command(['container','ls','-aq','--filter','name=^/'+name+'$']).strip()
                if remaining:
                    info=json.loads(command(['container','inspect',remaining.decode()]))[0]
                    assert info['Config']['Labels'].get(label)==value and info['Name']=='/'+name
                    command(['container','rm','-f',remaining.decode()])
            if created:
                item=json.loads(command(['volume','inspect',volume]))[0]
                assert item['Labels']=={real_services.LABEL if real_services else LABEL:identifier} and item['Name']==volume
                assert not command(['container','ls','-aq','--filter','volume='+volume]).strip()
                command(['volume','rm',volume])
        if active_owner is not None:cleanup_later(cleanup)
        else:cleanup()
    assert result is not None and key_refused and (active_owner is not None or journal.snapshot['status']=='stopped')
    report=dict(status='passed',caseCount=4 if migration else 2,realDatabaseServices=2,realJournalAndCheckpoint=True,
        realSnapshotDumpEncryptionAndRestore=True,rolesAndAllSchemaFingerprintVerified=True,
        applicationBackupBindingValidatorPassed=True,wrongRecoveredKeyRefused=key_refused,
        backup=result,migration=migration,services=services,sourceVolumesRetained=True,
        testJournalVolumeRemoved=active_owner is None,fixtureHelpersCleanupDeferred=active_owner is not None,
        productionContinuationUsed=pipeline is not None,
        keyWrappingFixtureOnly=True,independentRecoveryCustodyVerified=False,
        writerControlsFixtureOnly=True,productionEvidence=False,deploymentReady=False)
    if active_owner is not None:return report
    print(json.dumps(report))
