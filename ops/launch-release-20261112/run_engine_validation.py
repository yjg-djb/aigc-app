"""Independent local engine oracle for original cached image and synthetic layers.

Loads one uniquely tagged synthetic fixture only; never loads a flattened image.
All commands target the verified local Desktop engine, have bounded output and
no registry pulls, host mounts, credentials, network or service operations.
"""
import collections
import copy
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tarfile
import tempfile
import time
import uuid

HERE=Path(__file__).resolve().parent
def module(name):
    s=importlib.util.spec_from_file_location(name,HERE/(name+'.py'))
    m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
C=module('capture_local_archive');T=module('archive_tree');F=module('test_archive_tree')
PREFIX='__ido_tree_oracle_20261114'
OUT=HERE/'engine-validation-v4'
LABEL='io.ido.archive-tree-oracle'
TOKEN='archive-tree-20261114-v1-'+uuid.uuid4().hex[:12]
PROCESSES=[]
OWN_CONTAINERS=[]
OWN_IMAGE=None

def check(ok,code):
    if not ok:raise RuntimeError(code)

def write(path,value):
    path.write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8',newline='\n')

def sha_file(path):
    h=hashlib.sha256()
    with path.open('rb') as stream:
        for data in iter(lambda:stream.read(65536),b''):h.update(data)
    return h.hexdigest()

def command(name,args,max_bytes=1024**2,seconds=60,input_file=None,allow_failure=False):
    path=OUT/(name+'.stdout')
    with path.open('xb') as stream:
        result=C.capture([C.DOCKER,'--context','desktop-linux',*args],stream,max_bytes,seconds,input_file=input_file)
    PROCESSES.append(dict(step=name,arguments=args,stdoutFile=path.name,**result))
    write(OUT/'processes.json',PROCESSES)
    if not allow_failure:check(result['code']=='LOCAL_SAVE_COMPLETE','ORACLE_COMMAND_FAILED_'+name.upper().replace('-','_'))
    return path,result

def load_probe(path):
    rows={};groups=collections.defaultdict(list);native_differences={}
    with path.open('rb') as stream:
        for raw in stream:
            check(len(raw)<=16384 and len(rows)<250000,'ORACLE_OUTPUT_LIMIT')
            row=json.loads(raw)
            check(row['path'] not in rows,'ORACLE_DUPLICATE_PATH')
            rows[row['path']]=row
            if row['kind']=='file':groups[(row.pop('device'),row.pop('inode'))].append(row['path'])
    for paths in groups.values():
        for path in paths:
            row=rows[path]
            native=row.pop('nlink')
            check(native>=len(paths),'ORACLE_NATIVE_LINK_COUNT_BELOW_VISIBLE_ALIASES')
            if native!=len(paths):native_differences[path]=dict(nativeNlink=native,visibleAliases=len(paths))
            row.update(hardlinkCount=len(paths),hardlinkGroup=min(paths) if len(paths)>1 else None)
    return rows,native_differences

def probe(image,step):
    name=TOKEN+'-'+step
    OWN_CONTAINERS.append(name)
    args=['run','--rm','--pull=never','--network=none','--read-only','--user=0:0',
          '--memory=512m','--pids-limit=64','--cap-drop=ALL','--cap-add=DAC_READ_SEARCH',
          '--security-opt=no-new-privileges','--label',LABEL+'='+TOKEN,'--name',name,
          '-i','--entrypoint=python',image,'-I','-B','-']
    with (HERE/'tree_runtime_probe.py').open('rb') as stream:
        path,result=command(step,args,32*1024**2,180,stream)
    return load_probe(path)

def expected(database):
    db=sqlite3.connect('file:'+database.as_posix()+'?mode=ro',uri=True)
    try:return {r['path']:r for r in T.iter_records(db)}
    finally:db.close()

def differences(before,after):
    return {p:dict(before=before.get(p),after=after.get(p)) for p in set(before)|set(after) if before.get(p)!=after.get(p)}

def compare_cached(static,first,second):
    skipped={'','dev','etc/hosts','etc/hostname','etc/resolv.conf','.dockerenv','proc','sys'}
    source={p:r for p,r in static.items() if p not in skipped and not p.startswith(('dev/','proc/','sys/'))}
    delta=differences(source,first)
    check(set(delta)<= {'etc','etc/mtab'},'ORACLE_CACHED_UNEXPECTED_TREE_DIFFERENCE')
    repeated=differences(first,second)
    check(set(repeated)<= {'etc','etc/mtab'},'ORACLE_REPEAT_UNEXPECTED_TREE_DIFFERENCE')
    for p,item in repeated.items():
        check(item['before'] is not None and item['after'] is not None,'ORACLE_REPEAT_PATH_CHANGED')
        check({k for k in item['before'] if item['before'][k]!=item['after'][k]} <= {'mtimeNs'},'ORACLE_REPEAT_NON_MTIME_DIFFERENCE')
    if 'etc' in delta:
        check(source['etc'].keys()==first['etc'].keys(),'ORACLE_ETC_FIELDS_CHANGED')
        check({k for k in source['etc'] if source['etc'][k]!=first['etc'][k]}=={'mtimeNs'} and 'etc' in repeated,'ORACLE_ETC_MTIME_UNEXPLAINED')
    if 'etc/mtab' in delta:
        check('etc/mtab' not in source and first['etc/mtab']['kind']=='symlink' and first['etc/mtab']['target']=='/proc/mounts',
              'ORACLE_MTAB_UNEXPECTED')
        check('etc/mtab' in repeated,'ORACLE_MTAB_MTIME_UNEXPLAINED')
    return dict(observedPaths=len(first),comparedStaticPaths=len(source),rawTreeEqual=not delta,
                selectedArchiveFieldsAndContentEqualOutsideFixedRuntimeDifferences=True,visibleHardlinkGroupsEqual=True,
                fixedRuntimeDifferences=sorted(delta),sameImageRepeatMtimeVariation=sorted(repeated),
                excludedStaticPaths=sorted(set(static)-set(source)),
                excluded=['root mountpoint','/proc subtree','/sys subtree','/dev subtree','Docker /etc/hosts mount',
                          'Docker /etc/hostname mount','Docker /etc/resolv.conf mount','Docker /.dockerenv marker'],
                fullFilesystemEquivalenceVerified=False)

def fixture_archive(source,target,tag):
    p=PREFIX
    d=F.directory
    layers=[F.F.tar([d(p), (p+'/a',b'old'),F.hardlink(p+'/b',p+'/a'),d(p+'/d'),(p+'/d/old',b'old'),
                     d(p+'/box_1'),(p+'/box_1/gone',b'g'),d(p+'/boxX1'),(p+'/boxX1/keep',b'k'),
                     d(p+'/switch'),(p+'/switch/old',b'o'),F.symlink(p+'/link','../outside')]),
            F.F.tar([(p+'/a',b'new'),(p+'/d/new',b'new'),(p+'/d/.wh..wh..opq',b''),
                     (p+'/.wh.box_1',b''),(p+'/switch',b'file'),d(p+'/d'),d(p)]),
            F.F.tar([d(p+'/switch'),(p+'/switch/new',b'latest'),(p+'/same1',b'same'),(p+'/same2',b'same'),d(p)])]
    with tarfile.open(source,'r:') as outer:
        members={m.name:m for m in outer if m.isfile()}
        def read(name):
            check(members[name].size<=4*1024**2,'ORACLE_METADATA_LIMIT')
            return outer.extractfile(members[name]).read()
        index=json.loads(read('index.json'));root=index['manifests'][0]
        blob=lambda desc:read('blobs/sha256/'+desc['digest'][7:])
        manifest=json.loads(blob(root))
        if 'manifests' in manifest:manifest=json.loads(blob(manifest['manifests'][0]))
        config=json.loads(blob(manifest['config']))
        original_runtime=copy.deepcopy(config['config'])
        config['config']['ArgsEscaped']=True
        config['config'].setdefault('Labels',{})[LABEL]=TOKEN
        config['rootfs']['diff_ids']+=['sha256:'+hashlib.sha256(x).hexdigest() for x in layers]
        config.setdefault('history',[]).extend([{'created_by':'local synthetic tree oracle'} for _ in layers])
        extra={}
        for raw in layers:
            stored=gzip.compress(raw,mtime=0);digest=hashlib.sha256(stored).hexdigest()
            extra['blobs/sha256/'+digest]=stored
            manifest['layers'].append(dict(mediaType=F.F.OCI_GZIP,digest='sha256:'+digest,size=len(stored)))
        config_raw=T.A.canonical(config);config_digest=hashlib.sha256(config_raw).hexdigest()
        extra['blobs/sha256/'+config_digest]=config_raw
        manifest['config']=dict(mediaType=F.F.OCI_CONFIG,digest='sha256:'+config_digest,size=len(config_raw))
        manifest_raw=T.A.canonical(manifest);manifest_digest=hashlib.sha256(manifest_raw).hexdigest()
        extra['blobs/sha256/'+manifest_digest]=manifest_raw
        descriptor=dict(mediaType=F.F.OCI_MANIFEST,digest='sha256:'+manifest_digest,size=len(manifest_raw),
                        platform={'os':'linux','architecture':'amd64'},annotations={'io.containerd.image.name':tag,'org.opencontainers.image.ref.name':tag})
        extra['index.json']=T.A.canonical(dict(schemaVersion=2,manifests=[descriptor]))
        extra['manifest.json']=T.A.canonical([dict(Config='blobs/sha256/'+config_digest,RepoTags=[tag],Layers=['blobs/sha256/'+x['digest'][7:] for x in manifest['layers']])])
        needed={'oci-layout',*['blobs/sha256/'+x['digest'][7:] for x in manifest['layers']]}
        with tarfile.open(target,'w',format=tarfile.PAX_FORMAT) as out:
            for name in sorted(needed-set(extra)):
                member=members[name];header=tarfile.TarInfo(name);header.size=member.size;header.mode=0o400
                out.addfile(header,outer.extractfile(member))
            for name,raw in sorted(extra.items()):
                header=tarfile.TarInfo(name);header.size=len(raw);header.mode=0o400;out.addfile(header,io.BytesIO(raw))
    return dict(imageId='sha256:'+manifest_digest,os='linux',architecture='amd64',diffIds=config['rootfs']['diff_ids'],
                configSha256=T.A.sha(T.A.canonical(config['config'])),argsEscaped={'present':True,'value':True})

def main():
    global OWN_IMAGE,OUT
    check(sys.platform=='win32' and not sys.argv[1:],'FIXED_LOCAL_RUNNER_REQUIRED')
    OUT.mkdir(exist_ok=False)
    public_out=OUT
    OUT=Path(tempfile.mkdtemp(prefix='private-oracle-',dir=public_out))
    C.private_windows_directory(OUT)
    source_names=('archive_inspector.py','archive_tree.py','capture_local_archive.py','tree_runtime_probe.py','run_engine_validation.py')
    source_before={name:sha_file(HERE/name) for name in source_names}
    report=dict(status='oracle-incomplete',scope='local-independent-engine-not-host',serverChanged=False,
                hostArchiveVerified=False,flattenReady=False,buildReady=False,deploymentReady=False)
    try:
        context=json.loads(C.safe_command(['context','inspect','desktop-linux']))
        check(len(context)==1 and context[0].get('Name')=='desktop-linux' and context[0].get('Endpoints',{}).get('docker',{}).get('Host')=='npipe:////./pipe/dockerDesktopLinuxEngine','LOCAL_CONTEXT_REQUIRED')
        owned=list((HERE/'real-projection-v2').glob('owned-tree-*'))
        check(len(owned)==1,'OWNED_ARCHIVE_AMBIGUOUS');owned=owned[0]
        C.private_windows_directory(owned)
        archive=owned/'image.tar'
        previous=json.loads((HERE/'real-projection-v2/evidence.json').read_bytes())
        check(sha_file(archive)==previous['archiveSha256'],'OWNED_ARCHIVE_CHANGED')
        before=C.binding()
        check(shutil.disk_usage(owned).free>2*1024**3,'LOCAL_ORACLE_DISK_RESERVE')
        static=expected(owned/'index/tree.sqlite')
        first,first_nlink=probe(C.IMAGE,'cached-first');second,second_nlink=probe(C.IMAGE,'cached-repeat')
        check(not first_nlink and not second_nlink,'ORACLE_CACHED_UNEXPECTED_NATIVE_LINK_DIFFERENCE')
        report['cachedImageOracle']=compare_cached(static,first,second)
        work=Path(tempfile.mkdtemp(prefix='owned-oracle-',dir=OUT));C.private_windows_directory(work)
        fixture=work/'fixture.tar';tag='ido-tree-oracle-local:'+TOKEN
        binding=fixture_archive(archive,fixture,tag)
        check(binding['imageId']!=C.IMAGE,'FIXTURE_ID_NOT_NEW')
        _,existing=command('fixture-absent',['image','inspect','--format','{{.Id}}',binding['imageId']],allow_failure=True)
        check(existing['exitCode']==1,'FIXTURE_ALREADY_EXISTS_OR_INSPECT_UNKNOWN')
        index=work/'index';index.mkdir(mode=0o700)
        with fixture.open('rb') as stream:projected=T.project_archive(stream,binding,index)
        write(OUT/'fixture-projection.json',projected)
        check(projected['treeProjectionComplete'],'FIXTURE_PROJECTION_REFUSED')
        command('fixture-load',['image','load','--input',str(fixture)],seconds=120)
        OWN_IMAGE=binding['imageId']
        # Config is bounded and compared in memory only; never create a raw log.
        output=io.BytesIO()
        args=['image','inspect','--format',C.FORMAT,OWN_IMAGE]
        inspected=C.capture([C.DOCKER,'--context','desktop-linux',*args],output,1024**2,30,durable=False)
        PROCESSES.append(dict(step='fixture-inspect',arguments=args,sensitiveOutputDiscarded=True,**inspected))
        write(OUT/'processes.json',PROCESSES)
        check(inspected['code']=='LOCAL_SAVE_COMPLETE','FIXTURE_INSPECT_FAILED')
        value=json.loads(output.getvalue())
        check(value['id']==OWN_IMAGE and value['rootfs']['Layers']==binding['diffIds'] and
              T.A.sha(T.A.canonical(value['config']))==binding['configSha256'],'FIXTURE_CONFIG_OR_BINDING_CHANGED')
        check(value['config'].get('ArgsEscaped') is True,'FIXTURE_ARGS_ESCAPED_LOST')
        actual,native_differences=probe(OWN_IMAGE,'fixture-probe')
        check(native_differences=={PREFIX+'/b':dict(nativeNlink=2,visibleAliases=1)},'ORACLE_FIXTURE_UNEXPECTED_NATIVE_LINK_DIFFERENCE')
        want={p:r for p,r in expected(index/'tree.sqlite').items() if p==PREFIX or p.startswith(PREFIX+'/')}
        got={p:r for p,r in actual.items() if p==PREFIX or p.startswith(PREFIX+'/')}
        check(not differences(want,got),'FIXTURE_ENGINE_SEMANTICS_DIFFER')
        report.update(status='local-engine-oracle-passed',fixtureComparedPaths=len(want),syntheticArgsEscapedTrueRoundTrip=True,
                      syntheticConfigExact=True,cachedImageBindingStable=before==C.binding(),
                      fixtureVisibleAliasTopologyMatches=True,fixtureNativeNlinkEqualsVisibleAliases=False,
                      fixtureNativeNlinkDifference=dict(fixtureRole='lower hardlink b after upper replacement of a',nativeNlink=2,visibleAliases=1),
                      fullLstatMetadataEquivalenceVerified=False,
                      fixtureCases=['late opaque','lower hardlink alias survives replacement','SQL wildcard path isolation',
                                    'directory-file-directory replacement','symlink target','equal bytes remain separate inodes'],
                      fixtureImage=OWN_IMAGE,fixtureArchiveBytes=fixture.stat().st_size,
                      fixtureArchiveSha256=sha_file(fixture),temporaryArchiveRetained=True)
    except Exception as error:
        report.update(status='oracle-refused',code=str(error) if type(error) is RuntimeError and re_safe(str(error)) else 'ORACLE_INTERNAL_OR_IO_FAILED')
    finally:
        # Only names created by this run; inspect label before removing leftovers.
        cleanup=[]
        for number,name in enumerate(OWN_CONTAINERS):
            p,r=command('cleanup-inspect-'+str(number),['container','inspect','--format','{{index .Config.Labels "'+LABEL+'"}}',name],allow_failure=True)
            if r['exitCode']==0:
                check(p.read_text().strip()==TOKEN,'CLEANUP_CONTAINER_OWNERSHIP')
                command('cleanup-container-'+str(number),['container','rm','--force',name]);cleanup.append(name)
            else:check(r['exitCode']==1,'CLEANUP_CONTAINER_STATE_UNKNOWN')
        if OWN_IMAGE:
            p,_=command('cleanup-image-label',['image','inspect','--format','{{index .Config.Labels "'+LABEL+'"}}',OWN_IMAGE])
            check(p.read_text().strip()==TOKEN,'CLEANUP_IMAGE_OWNERSHIP')
            command('cleanup-image',['image','rm',OWN_IMAGE])
        report.update(ownContainersCleaned=True,ownFixtureImageRemoved=bool(OWN_IMAGE),processes=len(PROCESSES),
                      sourcePins=source_before,sourcePinsStable=source_before=={name:sha_file(HERE/name) for name in source_names})
        write(OUT/'evidence.json',report)
        write(public_out/'evidence.json',report)
    print(json.dumps(report))
    return 0 if report['status']=='local-engine-oracle-passed' else 1

def re_safe(value):
    return value.startswith(('ORACLE_','FIXTURE_','LOCAL_','OWNED_','CLEANUP_','FIXED_')) and all(c.isupper() or c.isdigit() or c=='_' for c in value)

if __name__=='__main__':sys.exit(main())
