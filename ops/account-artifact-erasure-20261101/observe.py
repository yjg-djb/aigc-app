"""Read-only catalogue observation. No business rows, credential reads, DDL or deployment."""
import argparse,hashlib,json,os,re,stat,subprocess,sys,time
from pathlib import Path
SQL="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL statement_timeout='10s';\nSET LOCAL lock_timeout='2s';\nSET LOCAL search_path=pg_catalog;\nWITH relations AS (\n SELECT c.oid,n.nspname schema,c.relname name,c.relkind kind,c.relrowsecurity rls,c.relforcerowsecurity force_rls\n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace\n WHERE n.nspname<>'information_schema' AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m')\n), columns AS (\n SELECT r.schema,r.name relation,a.attnum position,a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,\n CASE WHEN d.oid IS NULL THEN NULL ELSE encode(sha256(convert_to(pg_get_expr(d.adbin,d.adrelid),'UTF8')),'hex') END default_sha256\n FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped\n LEFT JOIN pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum\n), constraints AS (\n SELECT r.schema,r.name relation,k.conname name,k.contype type,k.conkey columns,k.confkey referenced_columns,k.confrelid::regclass::text referenced_relation,\n k.confdeltype on_delete,k.convalidated validated,encode(sha256(convert_to(pg_get_constraintdef(k.oid,true),'UTF8')),'hex') definition_sha256\n FROM pg_constraint k JOIN relations r ON r.oid=k.conrelid\n), triggers AS (\n SELECT r.schema,r.name relation,t.tgname name,t.tgenabled enabled,p.proname function,p.prosecdef security_definer,\n encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') function_sha256,\n encode(sha256(convert_to(pg_get_triggerdef(t.oid,true),'UTF8')),'hex') trigger_sha256\n FROM pg_trigger t JOIN relations r ON r.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid WHERE NOT t.tgisinternal\n), policies AS (\n SELECT r.schema,r.name relation,p.polname name,p.polcmd command,p.polpermissive permissive,p.polroles roles,\n encode(sha256(convert_to(coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''),'UTF8')),'hex') expression_sha256\n FROM pg_policy p JOIN relations r ON r.oid=p.polrelid\n)\nSELECT jsonb_build_object(\n 'format','ido-account-erasure-catalog-v1','observedAt',clock_timestamp(),'database',current_database(),\n 'readOnly',current_setting('transaction_read_only')='on','serverVersion',current_setting('server_version_num'),\n 'businessRowsRead',0,'coverageVerified',false,'readyForDeletion',false,\n 'limitsExceeded',(SELECT count(*)>5000 FROM relations) OR (SELECT count(*)>30000 FROM columns)\n   OR (SELECT count(*)>30000 FROM constraints) OR (SELECT count(*)>10000 FROM triggers) OR (SELECT count(*)>10000 FROM policies),\n 'relations',(SELECT coalesce(jsonb_agg(to_jsonb(r)-'oid' ORDER BY r.schema,r.name),'[]'::jsonb) FROM (SELECT * FROM relations ORDER BY schema,name LIMIT 5000) r),\n 'columns',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.schema,c.relation,c.position),'[]'::jsonb) FROM (SELECT * FROM columns ORDER BY schema,relation,position LIMIT 30000) c),\n 'constraints',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.schema,c.relation,c.name),'[]'::jsonb) FROM (SELECT * FROM constraints ORDER BY schema,relation,name LIMIT 30000) c),\n 'triggers',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.schema,t.relation,t.name),'[]'::jsonb) FROM (SELECT * FROM triggers ORDER BY schema,relation,name LIMIT 10000) t),\n 'policies',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.schema,p.relation,p.name),'[]'::jsonb) FROM (SELECT * FROM policies ORDER BY schema,relation,name LIMIT 10000) p),\n 'executorRoles',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',rolname,'login',rolcanlogin,'superuser',rolsuper,'bypassRls',rolbypassrls) ORDER BY rolname),'[]'::jsonb)\n FROM pg_roles WHERE rolname IN ('ido_account_erasure_worker','ido_material_storage_operator')),\n 'limits','Metadata only; excludes object destinations, supplier copies, business JSON, actual retention and complete erasure coverage.'\n);\nCOMMIT;\n"
DEFAULT_DATABASE='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
SNAPSHOTS=[
 ('creation-review18-20261029-v1','707d76152c4890b08663c8209acc56a9c68581b2e7e18ed8d48ad2e6de0fd262','e7f1d6d5ee14b83e585393f160ff2e8cb5d31d276414a36141dd904fa20782b4'),
 ('creation-review19-20261030-v1','7b2f5278c2e7c41c4309eddffde64ae98baef28df5174b9294def4cd373ed7c7','84aabc6082dbef168c5e3a10eb93ea5f146d396b7fa7309c1a00e96f65198928'),
 ('creation-review20-20261030-v1','1f4234cd7dfbed0987f946dcc45891077c5e228799d946dc1d7cc0d9c5baee69','9c8ed6874118a83712286bc6e8128f7c697e72d0f4608f2b650f10b80f4b8c8c')]

def need(ok,code):
    if not ok:raise ValueError(code)

def storage_values(environment):
    keys=['AGENT_APP_STORAGE_PROVIDER','AGENT_APP_OSS_BUCKET','AGENT_APP_OSS_REGION','AGENT_APP_OSS_EXPECTED_OWNER']
    values={key:environment.get(key) for key in keys}
    need(values[keys[0]]=='aliyun-oss' and values[keys[2]]=='cn-shenzhen' and re.fullmatch('[a-z0-9][a-z0-9-]{1,61}[a-z0-9]',str(values[keys[1]])) and re.fullmatch('[0-9]{8,32}',str(values[keys[3]])),'SNAPSHOT_STORAGE_UNCONFIRMED')
    canonical=json.dumps(['ai-private-oss-v1','aliyuncs.com',values[keys[2]],values[keys[1]],values[keys[3]],'virtual-host','ai-private-results/{userId}/{generationId}/{sha256}.{extension}'],separators=(',',':')).encode()
    return values,'oss-v1:'+hashlib.sha256(canonical).hexdigest()

def deployment_snapshots(base=Path('/srv/ido-mobile-candidate-v1'),snapshots=SNAPSHOTS):
    results=[]
    for name,manifest_sha,template_sha in snapshots:
        result={'runtime':name,'scope':'pinned deployment snapshot only','historicalCoverageVerified':False}
        def read(path,expected):
            need(str(path.resolve())==str(path),'SNAPSHOT_PATH_UNSAFE')
            fd=os.open(path,os.O_RDONLY|getattr(os,'O_NOFOLLOW',0)|getattr(os,'O_NONBLOCK',0))
            with os.fdopen(fd,'rb') as stream:
                before=os.fstat(stream.fileno());need(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size<=1048576 and (os.name=='nt' or not before.st_mode&0o022),'SNAPSHOT_FILE_UNSAFE')
                raw=stream.read(1048577);after=os.fstat(stream.fileno())
                signature=lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
                need(signature(before)==signature(after) and signature(os.stat(path,follow_symlinks=False))==signature(after),'SNAPSHOT_CHANGED')
            need(hashlib.sha256(raw).hexdigest()==expected,'SNAPSHOT_PIN_MISMATCH');return json.loads(raw)
        try:
            root=base/name
            manifest=read(root/'ai-deployment-manifest.json',manifest_sha)
            template=read(root/'runtime/linux-runtime-template.json',template_sha)
            need(manifest.get('destination')==str(root) and manifest.get('newTemplateSha256')==template_sha,'SNAPSHOT_SCOPE_CHANGED')
            # Public pinned templates contain credential references. Read no credential files and emit only this whitelist.
            environment=template['compose']['services']['api']['environment']
            values,identity=storage_values(environment)
            result.update(status='snapshot-storage-observed',manifestSha256=manifest_sha,templateSha256=template_sha,storage=values,storageIdentity=identity)
        except FileNotFoundError:result['status']='snapshot-not-present'
        except Exception as cause:
            result['status']='snapshot-refused';result['code']=str(cause) if isinstance(cause,ValueError) and re.fullmatch('[A-Z_]{1,100}',str(cause)) else 'SNAPSHOT_READ_UNCONFIRMED'
        results.append(result)
    return results

def observe(database,docker,container=None):
    need(re.fullmatch('[a-z][a-z0-9_]{0,62}',database),'DATABASE_NAME_INVALID')
    need(Path(docker).name.lower() in ('docker','docker.exe'),'DOCKER_EXECUTABLE_REQUIRED')
    command=[docker]+(['--host','unix:///var/run/docker.sock'] if os.name!='nt' else [])
    started=time.monotonic()
    def call(args,data=None,timeout=8):
        need(time.monotonic()-started<45,'OBSERVATION_DEADLINE')
        p=subprocess.run(command+args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout,check=False)
        need(len(p.stdout)<=8*1024*1024 and len(p.stderr)<=65536,'OUTPUT_LIMIT')
        return p
    def psql(identifier,db,sql,timeout=8):
        return call(['exec','-i','--user','postgres',identifier,'psql','-X','--no-password','-U','postgres','-h','/var/run/postgresql','-d',db,'-qAt','-v','ON_ERROR_STOP=1'],sql.encode(),timeout)
    if container:
        need(re.fullmatch('[a-f0-9]{12,64}',container),'EXACT_CONTAINER_ID_REQUIRED')
        candidates=[container]
    else:
        p=call(['ps','--format','{{json .}}']);need(p.returncode==0,'LOCAL_DOCKER_UNAVAILABLE')
        rows=[json.loads(line) for line in p.stdout.decode().splitlines() if line.strip()]
        # Release containers can use digest-only image references. Do not guess from an image tag.
        candidates=[r['ID'] for r in rows]
        need(0<len(candidates)<=20 and all(re.fullmatch('[a-f0-9]{12,64}',c) for c in candidates),'DATABASE_CONTAINER_DISCOVERY_REFUSED')
    matches=[]
    for identifier in candidates:
        p=psql(identifier,'postgres',"BEGIN READ ONLY; SELECT 1 FROM pg_catalog.pg_database WHERE datname='"+database+"'; COMMIT;")
        if p.returncode==0 and p.stdout.strip()==b'1':matches.append(identifier)
    need(len(matches)==1,'DATABASE_CONTAINER_MISSING_OR_AMBIGUOUS')
    identifier=matches[0]
    def binding():
        p=call(['inspect','--format','{{.Id}} {{.Image}} {{.State.Running}}',identifier]);need(p.returncode==0,'CONTAINER_BINDING_UNAVAILABLE')
        parts=p.stdout.decode().strip().split();need(len(parts)==3 and re.fullmatch('[a-f0-9]{64}',parts[0]) and re.fullmatch('sha256:[a-f0-9]{64}',parts[1]) and parts[2]=='true','CONTAINER_BINDING_INVALID')
        return {'id':parts[0],'image':parts[1]}
    before=binding();p=psql(identifier,database,SQL,15)
    need(p.returncode==0,'READ_ONLY_QUERY_REFUSED');report=json.loads(p.stdout)
    need(report.get('format')=='ido-account-erasure-catalog-v1' and report.get('database')==database and report.get('readOnly') is True and report.get('businessRowsRead')==0 and report.get('limitsExceeded') is False,'CATALOG_REPORT_INVALID')
    need(binding()==before,'DATABASE_CONTAINER_CHANGED')
    report['container']=before;report['querySha256']=hashlib.sha256(SQL.encode()).hexdigest()
    report['deploymentSnapshots']=deployment_snapshots()
    return report

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--database',default=DEFAULT_DATABASE);p.add_argument('--docker',default='docker');p.add_argument('--container');p.add_argument('--out',default='account-erasure-catalog-'+time.strftime('%Y%m%dT%H%M%SZ',time.gmtime())+'.json');args=p.parse_args()
    report=observe(args.database,args.docker,args.container);raw=(json.dumps(report,ensure_ascii=True,sort_keys=True)+'\n').encode()
    target=Path(args.out).absolute();need(target.parent.is_dir(),'OUTPUT_PARENT_MISSING')
    flags=os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,'O_NOFOLLOW',0)
    fd=os.open(target,flags,0o600)
    with os.fdopen(fd,'wb') as stream:
        stream.write(raw);stream.flush();os.fsync(stream.fileno())
        if hasattr(os,'fchown') and os.geteuid()==0 and os.environ.get('SUDO_UID','').isdigit() and os.environ.get('SUDO_GID','').isdigit():
            os.fchown(stream.fileno(),int(os.environ['SUDO_UID']),int(os.environ['SUDO_GID']))
    print(json.dumps({'status':'catalog-observed-read-only','report':str(target),'sha256':hashlib.sha256(raw).hexdigest(),'relations':len(report['relations']),'businessRowsRead':0,'servicesChanged':False,'readyForDeletion':False}))
if __name__=='__main__':
    try:main()
    except Exception as cause:
        code=str(cause) if isinstance(cause,ValueError) and re.fullmatch('[A-Z_]{1,100}',str(cause)) else 'CATALOG_OBSERVATION_REFUSED'
        print(json.dumps({'status':'catalog-observation-refused','code':code,'servicesChanged':False,'readyForDeletion':False}));sys.exit(1)
