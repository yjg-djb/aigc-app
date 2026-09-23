"""Install the private-media lifecycle extension under the existing host lease.

Reuses verified dual-database backup, retirement and fixed-unit selection.
After healthy reopening, dispatches the separately approved single-image import.
No image generation or mobile build is performed here.
"""
import base64
import hashlib
import json
from pathlib import Path
import types


def require(ok):
    if ok is not True: raise ValueError('MANAGED_MODELS_HOST_REFUSED')


def installation_sql(delivery, expected):
    ledger = json.dumps(delivery['ledger'], separators=(',', ':'))
    require("'" not in ledger and len(expected) == 64 and all(c in '0123456789abcdef' for c in expected))
    body = delivery['schemaSql']
    require(hashlib.sha256(body.encode()).hexdigest() == delivery['schemaChecksum'])
    return ("BEGIN; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='5s'; SET LOCAL search_path=public,pg_catalog;\n"
        "SELECT pg_advisory_xact_lock(1908202608);\nDO $managed$ BEGIN\n"
        "IF (SELECT jsonb_agg(jsonb_build_object('id',id,'checksum',checksum) ORDER BY id) FROM app_schema_migrations) IS DISTINCT FROM '"+ledger+"'::jsonb "
        "THEN RAISE EXCEPTION 'MANAGED_MODEL_LEDGER_CHANGED'; END IF;\n"
        "IF to_regnamespace('company_asset_lifecycle') IS NOT NULL THEN RAISE EXCEPTION 'MANAGED_MODEL_ALREADY_INSTALLED'; END IF;\n"
        "IF ("+OBJECT_DIGEST+") <> '"+expected+"' THEN RAISE EXCEPTION 'MANAGED_MODEL_SOURCE_CHANGED'; END IF;\nEND $managed$;\n"
        +body+"\nINSERT INTO company_asset_lifecycle.schema_version(version,checksum) VALUES(1,'"+delivery['schemaChecksum']+"');\nCOMMIT;\n")


# Exclude only cleanup bookkeeping; immutable source identity and revocation
# remain checked after successor startup resumes ordinary expired-object cleanup.
OBJECT_DIGEST = """SELECT encode(sha256(convert_to(jsonb_build_object(
 'assets',(SELECT coalesce(jsonb_agg(to_jsonb(a)-array['cleanup_token','cleanup_after','last_absence_at'] ORDER BY id),'[]'::jsonb) FROM ai_agent_company_assets a),
 'models',(SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]'::jsonb) FROM ai_agent_system_models m))::text,'UTF8')),'hex')"""


def host_class(base, operations, derive, delivery):
    overrides = dict(BEFORE=derive.BEFORE, AFTER=derive.AFTER, OLD_MANIFEST=derive.PARENT,
        NEW_MANIFEST=delivery['runtimeManifest'], OLD_TEMPLATE=delivery['beforeTemplate'], NEW_TEMPLATE=delivery['afterTemplate'],
        OPERATION_FOLDER='managed-system-models-20260923-v1', MAINTENANCE_ID=delivery['scope']['maintenanceId'], SCOPE=delivery['scope'])
    for key, value in overrides.items(): setattr(operations, key, value)
    Parent = operations.host_class(base)

    class Host(Parent):
        def import_model(self):
            self.guard('finish')
            require(delivery['scope']['maximumModelReviews']==1 and self.health.verify_ready('after',True) is True)
            require(not (self.folder/'model-import-dispatch.json').exists())
            source=self.model_source
            require(hashlib.sha256(source).hexdigest()==delivery['sources']['managed-system-model-import.mjs']['sha256'])
            image=self.C.read(Path(derive.AFTER)/'operations/ai-digital-model-v1.png')
            require(len(image)==delivery['model']['bytes'] and hashlib.sha256(image).hexdigest()==delivery['model']['sha256'])
            state=self.reader.read();cid=state['resources']['container']['api'];observed=self.C.inspect('container',cid)
            require(observed['Image']==derive.API and observed['State']['Running'] is True
                and observed['Config']['Labels'].get('io.ido.mobile-candidate-deployment')==self.C.ID
                and observed['Config']['Labels'].get('io.ido.mobile-candidate-role')=='api')
            self.record('model-import-dispatch',dict(model=delivery['model'],maximumReviews=1))
            secret=self.C.credentials();frame=bytearray();payload=bytearray()
            try:
                frame=secret.frame('api')
                payload=bytearray(self.C.canonical(dict(frame=frame.decode('ascii'),image=base64.b64encode(image).decode('ascii'))))
                invoke="\nsetTimeout(()=>process.exit(124),100000).unref();run(process.stdin).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.log(JSON.stringify({status:'model-import-unconfirmed'}));process.exitCode=1;});"
                raw=self.C.docker(['exec','-i','--user','1000:1000',cid,'node','--input-type=module','-e',source.decode()+invoke],payload,timeout=110,limit=4096)
                result=json.loads(raw)
                require(result['status']=='model-imported' and result['sha256']==delivery['model']['sha256']
                    and result['modelId']==delivery['model']['modelId'] and result['assetId']==delivery['model']['assetId']
                    and result['retention']=='until_revoked' and result['moderationPosts'] in (0,1))
                self.record('model-import-complete',result)
                return result
            finally:
                frame[:]=b'\0'*len(frame);payload[:]=b'\0'*len(payload);secret.close()

        def apply(self,authorize):
            super().apply(authorize)
            # API is healthy/open before import. A failed single-image review
            # leaves that service available; no unrelated database rollback.
            try:
                result=self.import_model()
                return dict(status='managed-models-live',model=result,displayAccepted=False)
            except BaseException:
                self.record('model-import-unconfirmed',dict(automaticRetry=False,servicesRestored=True))
                return dict(status='managed-models-service-live-import-unconfirmed',displayAccepted=False,automaticRetry=False)

        def database_source(self, running=False):
            if not running: return self.resources.source('app-db')
            self.lease(); state = self.reader.read(); key = self.selected()
            require(key in ('before', 'after') and state['status'] == 'ready')
            cid = state['resources']['container']['app-db']; observed = self.C.inspect('container', cid)
            spec = self.runtimes[key]['template']['compose']['services']['app-db']
            require(observed['Id'] == cid and observed['Image'] == spec['image'] and observed['State']['Running'] is True
                and observed['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == self.C.ID
                and observed['Config']['Labels'].get('io.ido.mobile-candidate-role') == 'app-db')
            return dict(containerId=cid, image=spec['image'], user=spec['environment']['POSTGRES_USER'], database=spec['environment']['POSTGRES_DB'])

        def query(self, sql, running=False, write=False):
            self.guard() if write else self.lease()
            before = self.database_source(running)
            raw = self.C.docker(['exec','-i','--user','postgres',before['containerId'],'psql','-X','--no-password','-h','/var/run/postgresql',
                '-p','5432','-U',before['user'],'-d',before['database'],'-qAt','-v','ON_ERROR_STOP=1'], sql.encode(), timeout=45, limit=65536)
            require(self.database_source(running) == before)
            return raw

        def snapshot(self, running=False):
            sql = """BEGIN READ ONLY; SET LOCAL statement_timeout='5s';
SELECT json_build_object('identity',json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname),
 'objects',("""+OBJECT_DIGEST+r"""),'installed',to_regnamespace('company_asset_lifecycle') IS NOT NULL)
 FROM pg_control_system() c CROSS JOIN pg_database d WHERE d.datname=current_database();
SELECT to_regnamespace('company_asset_lifecycle') IS NOT NULL AS installed \gset
\if :installed
SELECT json_build_object('versions',(SELECT json_agg(t) FROM company_asset_lifecycle.schema_version t),
 'nullable',(SELECT is_nullable='YES' FROM information_schema.columns WHERE table_schema='public' AND table_name='ai_agent_company_assets' AND column_name='expires_at'));
\endif
ROLLBACK;
"""
            raw = self.query(sql, running).decode(); rows=[]; decoder=json.JSONDecoder()
            while raw.strip():
                value, end = decoder.raw_decode(raw.lstrip()); rows.append(value); raw=raw.lstrip()[end:]
            require(len(rows) in (1,2))
            identity = hashlib.sha256(json.dumps(rows[0]['identity'],separators=(',',':')).encode()).hexdigest()
            require(identity == self.entry.IDENTITIES['databaseIdentity'])
            require(len(rows) == (2 if rows[0]['installed'] else 1))
            return rows

        def check(self):
            result = super().check()
            require(self.snapshot(True)[0]['installed'] is False)
            return {**result, 'status':'managed-models-preflight-passed'}

        def activation_plan(self):
            original = self.snapshot()[0]
            require(original['installed'] is False)
            return dict(extension='company_asset_lifecycle', checksum=delivery['schemaChecksum'], originalObjects=original['objects'])

        def completed(self, running=False):
            rows = self.snapshot(running)
            require(rows[0]['objects'] == self.activation['originalObjects'] and rows[0]['installed'] is True
                and rows[1] == dict(versions=[dict(version=1,checksum=delivery['schemaChecksum'])],nullable=True))
            return True

        def activate(self):
            self.inspect_activation()
            require(not (self.folder/'schema-dispatch.json').exists())
            self.record('schema-dispatch',dict(checksum=delivery['schemaChecksum'], originalObjects=self.activation['originalObjects']))
            self.query(installation_sql(delivery,self.activation['originalObjects']),write=True)
            self.inspect_activation(); require(self.completed() is True)
            self.record('activation-verified',dict(planSha256=self.new['owner'].plan_sha(self.frozen),activationVerified=True))

        def safe_failure(self):
            # The only maintenance writer is psql inside the owned maintenance DB,
            # bounded by statement_timeout; stopping those DBs also stops that writer.
            self.cleanup_mode=True;self.boundary();self.close_gates()
            self.systemctl('stop',*self.units.UNITS,timeout=630);self.stopped_writers()
            self.record('failure',dict(admissionOpen=False,automaticRetry=False,databasesRestored=False))
            if self.resources is None:self.database_owner()
            D=self.loaded['flow'].D
            for role,spec in self.resources.specs.items():
                cid=self.resources.find(role)
                if cid is None:continue
                require(json.loads(self.C.read(self.resources.path(role,'create'),mode=0o400))==dict(format='ido-designer-database-create-v1',spec=spec))
                binding={**spec,'containerId':cid}
                if self.resources.path(role,'binding').exists():require(json.loads(self.C.read(self.resources.path(role,'binding'),mode=0o400))==binding)
                source=D.DatabaseContainment(self.private_common(),types.SimpleNamespace(assert_lease=self.lease),self.stopped_writers,binding,scope_sha256=self.resources.scope_sha)
                state=self.C.inspect('container',cid)['State'];source.verify(allow_created=state['Status']=='created',allow_exited=state['Status']=='exited')
                if state['Running']:self.C.docker(['container','stop','--time','30',cid])
                state=self.C.inspect('container',cid)['State'];source.verify(allow_created=state['Status']=='created',allow_exited=state['Status']=='exited')
            self.record('cleanup-complete',dict(admissionOpen=False,ownedProcessesStopped=True,volumesRemoved=False))

        def resume(self, authorize):
            raise ValueError('MANAGED_MODELS_AUTOMATIC_RETRY_NOT_ALLOWED')

    return Host
