"""Bounded local archive reconstruction, never a host builder or deployment gate.

Fresh index and payload are produced in one call. No external passed-index or
proof JSON is accepted. Runtime-root and native-overlay metadata remain unproven.
"""
import copy
import decimal
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import tarfile
import time
import zlib

HERE=Path(__file__).resolve().parent
SPEC=importlib.util.spec_from_file_location('flatten_tree',HERE/'archive_tree.py')
T=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(T)
A=T.A
LIMITS=dict(payloadBytes=1024**3,layerBytes=1536*1024**2,ociBytes=1536*1024**2,
            scratchBytes=5*1024**3,readBytes=12*1024**3,decodedBytes=8*1024**3,
            freeReserveBytes=1024**3,seconds=600)
RUNTIME_KEYS={'User','Env','Entrypoint','Cmd','WorkingDir','Labels','ExposedPorts','ArgsEscaped',
              'Healthcheck','StopSignal','StopTimeout','Shell','Volumes','OnBuild',
              'Hostname','Domainname','AttachStdin','AttachStdout','AttachStderr',
              'Tty','OpenStdin','StdinOnce','NetworkDisabled','MacAddress'}
ID_FIELDS=('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')


def require(ok,code,category='integrity'):
    if not ok:raise A.Refused(code,category)


def file_identity(stream):
    try:return tuple(getattr(os.fstat(stream.fileno()),key) for key in ID_FIELDS)
    except (AttributeError,io.UnsupportedOperation):return None


def private_directory(path,empty=True):
    value=path.lstat()
    require(stat.S_ISDIR(value.st_mode) and not path.is_symlink(),'FLAT_PRIVATE_DIRECTORY_REQUIRED','input')
    if os.name!='nt':
        require(value.st_uid==os.geteuid() and stat.S_IMODE(value.st_mode)==0o700,'FLAT_PRIVATE_DIRECTORY_REQUIRED','input')
    if empty:require(not any(path.iterdir()),'FLAT_EMPTY_WORKSPACE_REQUIRED','input')
    return T.identity(value)


class Budget:
    def __init__(self,work,limits,cancelled):
        self.work=Path(work);self.directory_identity=private_directory(self.work)
        self.limits=dict(LIMITS)
        if limits:
            require(set(limits)<=set(self.limits),'FLAT_LIMIT_KEYS','input');self.limits.update(limits)
        require(all(type(x)is int and x>0 for x in self.limits.values()),'FLAT_LIMIT_VALUES','input')
        self.cancelled=cancelled or (lambda:False);self.started=time.monotonic();self.last_disk=0
        self.read_bytes=self.decoded_bytes=self.write_bytes=self.scratch_peak=0
        self.guard(True)

    def guard(self,force=False):
        require(not self.cancelled(),'FLAT_CANCELLED','resource')
        require(time.monotonic()-self.started<=self.limits['seconds'],'FLAT_TIME_LIMIT','resource')
        require(T.identity(self.work.lstat())==self.directory_identity,'FLAT_WORKSPACE_CHANGED','input')
        require(self.read_bytes<=self.limits['readBytes'] and self.decoded_bytes<=self.limits['decodedBytes'],
                'FLAT_CUMULATIVE_READ_OR_DECODE_LIMIT','resource')
        if force or time.monotonic()-self.last_disk>=0.25:
            self.last_disk=time.monotonic()
            size=0
            for name in ('payload.bin','payload.sqlite','payload.sqlite-journal','layer.tar','image.oci.tar',
                         'index/tree.sqlite','index/tree.sqlite-journal','roundtrip/tree.sqlite','roundtrip/tree.sqlite-journal'):
                path=self.work/name
                if path.exists():
                    require(path.is_file() and not path.is_symlink(),'FLAT_SCRATCH_FILE_CHANGED','input')
                    size+=path.stat().st_size
            self.scratch_peak=max(self.scratch_peak,size)
            require(size<=self.limits['scratchBytes'],'FLAT_SCRATCH_LIMIT','resource')
            require(shutil.disk_usage(self.work).free>=self.limits['freeReserveBytes'],'FLAT_FREE_SPACE_RESERVE','resource')

    def decoded(self,size):
        self.decoded_bytes+=size;self.guard()


class Reader:
    def __init__(self,source,budget):self.source,self.budget=source,budget
    def read(self,size=-1):
        require(type(size)is int and 0<=size<=A.CHUNK,'FLAT_UNBOUNDED_READ','input')
        self.budget.guard();raw=self.source.read(size)
        self.budget.read_bytes+=len(raw);self.budget.guard();return raw
    def seek(self,*args):return self.source.seek(*args)
    def tell(self):return self.source.tell()
    def fileno(self):return self.source.fileno()


class Writer:
    def __init__(self,path,budget,limit):
        self.path,self.budget,self.limit=path,budget,limit
        self.stream=path.open('xb');self.digest=hashlib.sha256();self.count=0
    def write(self,raw):
        require(len(raw)<=A.CHUNK,'FLAT_UNBOUNDED_WRITE','input')
        self.budget.guard();require(self.count+len(raw)<=self.limit,'FLAT_OUTPUT_LIMIT','resource')
        view=memoryview(raw)
        while view:
            written=self.stream.write(view)
            require(type(written)is int and 0<written<=len(view),'FLAT_SHORT_WRITE','resource')
            self.digest.update(view[:written]);self.count+=written;self.budget.write_bytes+=written;view=view[written:]
    def bytes(self,raw):
        for offset in range(0,len(raw),A.CHUNK):self.write(raw[offset:offset+A.CHUNK])
    def close(self):
        if not self.stream.closed:
            self.stream.flush();os.fsync(self.stream.fileno());self.stream.close();self.budget.guard(True)
    def proof(self):return dict(bytes=self.count,sha256=self.digest.hexdigest())


class CatalogIndex(T.Index):
    def __init__(self,workspace,limits,cancelled):
        super().__init__(workspace,limits,cancelled)
        self.config_raw=None
        self.db.execute('CREATE TABLE layers(number INTEGER PRIMARY KEY,diffid TEXT,media TEXT,offset INTEGER,size INTEGER,sha TEXT)')
        self.db.execute('CREATE INDEX nodes_origin ON nodes(origin_layer,origin_offset,inode)')
    def image_config(self,raw):self.config_raw=raw
    def layer_source(self,number,expected,media,offset,size,sha):
        self.db.execute('INSERT INTO layers VALUES(?,?,?,?,?,?)',(number,expected,media,offset,size,sha))


def digest_file(path,budget):
    with path.open('rb') as source:
        start=file_identity(source);reader=Reader(source,budget);digest=hashlib.sha256()
        while True:
            raw=reader.read(A.CHUNK)
            if not raw:break
            digest.update(raw)
        require(file_identity(source)==start,'FLAT_FILE_CHANGED')
        return dict(bytes=source.tell(),sha256=digest.hexdigest())


def ro_database(path):return sqlite3.connect('file:'+path.as_posix()+'?mode=ro',uri=True)


def collect(source,index,payload_db,writer,budget):
    """Read complete layers; copy only final live inode byte ranges once."""
    captured=0
    for number,expected,media,offset,size,stored_sha in index.execute('SELECT * FROM layers ORDER BY number'):
        budget.guard()
        slices=A.Slice(source,offset,size,A.Budget())
        if media in A.GZIP_TYPES:decoded=gzip.GzipFile(fileobj=slices,mode='rb')
        elif media in A.TAR_TYPES or media=='classic-tar':decoded=slices
        else:raise A.Unsupported('FLAT_LAYER_COMPRESSION_UNSUPPORTED')
        hashed=A.Hashed(decoded,A.Budget())
        def read(count):
            raw=A.read_exact(hashed,count);budget.decoded(len(raw));return raw
        try:
            payload_db.execute('BEGIN IMMEDIATE')
            for inode,origin,size,sha in index.execute("SELECT inode,origin_offset,size,sha256 FROM nodes WHERE kind='file' AND origin_layer=? ORDER BY origin_offset,inode",(number,)):
                require(origin>=hashed.position,'FLAT_PAYLOAD_ORIGIN_ORDER')
                left=origin-hashed.position
                while left:
                    raw=read(min(A.CHUNK,left));left-=len(raw)
                start=writer.count;digest=hashlib.sha256();left=size
                while left:
                    raw=read(min(A.CHUNK,left));digest.update(raw);writer.write(raw);left-=len(raw)
                require(digest.hexdigest()==sha,'FLAT_PAYLOAD_CONTENT_MISMATCH')
                payload_db.execute('INSERT INTO payload VALUES(?,?,?,?)',(inode,start,size,sha));captured+=1
            while True:
                raw=hashed.read(A.CHUNK)
                if not raw:break
                budget.decoded(len(raw))
            require('sha256:'+hashed.hash.hexdigest()==expected,'FLAT_SECOND_PASS_DIFFID_MISMATCH')
            payload_db.execute('COMMIT')
        except (gzip.BadGzipFile,EOFError,zlib.error):
            raise A.Refused('FLAT_SECOND_PASS_COMPRESSION_INVALID') from None
        finally:
            if media in A.GZIP_TYPES:decoded.close()
    require(captured==index.execute("SELECT count(*) FROM nodes WHERE kind='file'").fetchone()[0],
            'FLAT_LIVE_INODE_COUNT_MISMATCH')
    return captured


def header(row,primary):
    path,inode,kind,mode,uid,gid,mtime,size,sha,link=row
    info=tarfile.TarInfo(path.decode('utf-8') if path else '.')
    info.uid,info.gid,info.mode=uid,gid,mode
    ns=int(mtime);info.mtime=ns//1000000000
    with decimal.localcontext() as ctx:
        ctx.prec=40;info.pax_headers={'mtime':format(decimal.Decimal(ns)/1000000000,'f')}
    info.uname=info.gname=''
    if kind=='directory':info.type=tarfile.DIRTYPE
    elif kind=='symlink':info.type=tarfile.SYMTYPE;info.linkname=link
    elif kind=='file':
        if primary!=path:info.type=tarfile.LNKTYPE;info.linkname=primary.decode('utf-8')
        else:info.type=tarfile.REGTYPE;info.size=size
    else:raise A.Unsupported('FLAT_NODE_KIND_UNSUPPORTED')
    return info


def rows(index):
    for row in index.execute('SELECT p.path,n.inode,n.kind,n.mode,n.uid,n.gid,n.mtime_ns,n.size,n.sha256,n.link FROM paths p JOIN nodes n ON n.inode=p.inode ORDER BY p.path'):
        primary=index.execute('SELECT min(path) FROM paths WHERE inode=?',(row[1],)).fetchone()[0]
        yield row,primary


def tar_end(writer):
    writer.bytes(b'\0'*1024)
    writer.bytes(b'\0'*((-writer.count)%tarfile.RECORDSIZE))


def emit_layer(index,payload_db,payload_path,writer,budget):
    with payload_path.open('rb') as raw:
        before=file_identity(raw);source=Reader(raw,budget)
        for row,primary in rows(index):
            info=header(row,primary);writer.bytes(info.tobuf(tarfile.PAX_FORMAT,'utf-8','strict'))
            if info.isfile():
                item=payload_db.execute('SELECT offset,size,sha FROM payload WHERE inode=?',(row[1],)).fetchone()
                require(item is not None and (item[1],item[2])==(row[7],row[8]),'FLAT_PAYLOAD_MAP_CHANGED')
                offset,size,sha=item;source.seek(offset);digest=hashlib.sha256();left=size
                while left:
                    part=source.read(min(A.CHUNK,left));require(part,'FLAT_PAYLOAD_TRUNCATED')
                    digest.update(part);writer.write(part);left-=len(part)
                require(digest.hexdigest()==sha,'FLAT_EMITTED_PAYLOAD_CHANGED')
                writer.bytes(b'\0'*((-size)%512))
        require(file_identity(raw)==before,'FLAT_PAYLOAD_FILE_CHANGED')
    tar_end(writer)


def runtime_config(config):
    runtime=config.get('config')
    require(type(runtime)is dict and set(runtime)<=RUNTIME_KEYS,'FLAT_CONFIG_FIELDS_UNSUPPORTED','unsupported-feature')
    require(runtime.get('Volumes') in (None,{}) and runtime.get('OnBuild') in (None,[]),
            'FLAT_CONFIG_VOLUME_OR_ONBUILD_UNSUPPORTED','unsupported-feature')
    for key,value in runtime.items():
        if value is None:continue
        if key in ('Env','Entrypoint','Cmd','Shell','OnBuild'):
            require(type(value)is list and all(type(x)is str for x in value),'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
        elif key in ('User','WorkingDir','StopSignal','Hostname','Domainname','MacAddress'):
            require(type(value)is str,'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
        elif key in ('ArgsEscaped','AttachStdin','AttachStdout','AttachStderr','Tty','OpenStdin','StdinOnce','NetworkDisabled'):
            require(type(value)is bool,'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
        elif key=='Labels':
            require(type(value)is dict and all(type(k)is str and type(v)is str for k,v in value.items()),'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
        elif key in ('ExposedPorts','Volumes'):
            require(type(value)is dict and all(type(k)is str and type(v)is dict and not v for k,v in value.items()),'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
        elif key=='StopTimeout':
            require(type(value)is int and value>=0,'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
        elif key=='Healthcheck':
            require(type(value)is dict and set(value)<={'Test','Interval','Timeout','Retries','StartPeriod','StartInterval'},'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
            for name,item in value.items():
                require((type(item)is list and all(type(x)is str for x in item)) if name=='Test' else type(item)is int and item>=0,
                        'FLAT_CONFIG_VALUE_UNSUPPORTED','unsupported-feature')
    if 'ArgsEscaped' in runtime:require(type(runtime['ArgsEscaped'])is bool,'FLAT_ARGS_ESCAPED_TYPE')
    return runtime


def remaining_archive_limits(budget,limits):
    left=budget.limits['decodedBytes']-budget.decoded_bytes
    require(left>0,'FLAT_CUMULATIVE_READ_OR_DECODE_LIMIT','resource')
    values=dict(limits or {})
    values['expandedBytes']=min(values.get('expandedBytes',A.DEFAULT_LIMITS['expandedBytes']),left)
    return values


def package(config,layer,layer_path,writer,tag,budget):
    old_runtime=A.canonical(runtime_config(config))
    new=copy.deepcopy(config)
    new['rootfs']={'type':'layers','diff_ids':['sha256:'+layer['sha256']]}
    new['history']=[{'created_by':'bounded local archive reconstruction; not a host release'}]
    if 'created' in config:new['history'][0]['created']=config['created']
    require(A.canonical(new['config'])==old_runtime,'FLAT_RUNTIME_CONFIG_CHANGED')
    raw=A.canonical(new);config_sha=A.sha(raw)
    layer_name='blobs/sha256/'+layer['sha256'];config_name='blobs/sha256/'+config_sha
    manifest=dict(schemaVersion=2,mediaType='application/vnd.oci.image.manifest.v1+json',
                  config=dict(mediaType='application/vnd.oci.image.config.v1+json',digest='sha256:'+config_sha,size=len(raw)),
                  layers=[dict(mediaType='application/vnd.oci.image.layer.v1.tar',digest='sha256:'+layer['sha256'],size=layer['bytes'])])
    manifest_raw=A.canonical(manifest);manifest_sha=A.sha(manifest_raw)
    descriptor=dict(mediaType=manifest['mediaType'],digest='sha256:'+manifest_sha,size=len(manifest_raw),platform={'os':'linux','architecture':'amd64'})
    if tag:
        # containerd stores io.containerd.image.name literally; Docker resolves
        # short CLI references to docker.io/library. Keep the owned scope exact.
        reference='docker.io/library/'+tag
        descriptor['annotations']={'io.containerd.image.name':reference,'org.opencontainers.image.ref.name':reference}
    files={'oci-layout':A.canonical({'imageLayoutVersion':'1.0.0'}),'index.json':A.canonical(dict(schemaVersion=2,manifests=[descriptor])),
           config_name:raw,'blobs/sha256/'+manifest_sha:manifest_raw,
           'manifest.json':A.canonical([dict(Config=config_name,RepoTags=[tag] if tag else [],Layers=[layer_name])])}
    for name,value in sorted(files.items()):
        info=tarfile.TarInfo(name);info.size=len(value);info.mode=0o400
        writer.bytes(info.tobuf(tarfile.PAX_FORMAT,'utf-8','strict'));writer.bytes(value);writer.bytes(b'\0'*((-len(value))%512))
    info=tarfile.TarInfo(layer_name);info.size=layer['bytes'];info.mode=0o400
    writer.bytes(info.tobuf(tarfile.PAX_FORMAT,'utf-8','strict'))
    with layer_path.open('rb') as raw:
        before=file_identity(raw);source=Reader(raw,budget);digest=hashlib.sha256()
        while True:
            chunk=source.read(A.CHUNK)
            if not chunk:break
            writer.write(chunk);digest.update(chunk)
        require(source.tell()==layer['bytes'] and digest.hexdigest()==layer['sha256'] and file_identity(raw)==before,'FLAT_LAYER_FILE_CHANGED')
    writer.bytes(b'\0'*((-layer['bytes'])%512));tar_end(writer)
    escaped={'present':'ArgsEscaped' in new['config']}
    if escaped['present']:escaped['value']=new['config']['ArgsEscaped']
    return dict(imageId='sha256:'+manifest_sha,os='linux',architecture='amd64',diffIds=new['rootfs']['diff_ids'],
                configSha256=A.sha(old_runtime),argsEscaped=escaped)


def flatten_archive(source,binding,workspace,limits=None,index_limits=None,archive_limits=None,cancelled=None,*,tag=None):
    report=dict(format='ido-local-flatten-artifact-v1',status='flatten-artifact-refused',artifactComplete=False,
                fullFilesystemEquivalenceVerified=False,runtimeRootMetadataEquivalenceVerified=False,
                nativeOverlayNlinkEquivalenceVerified=False,hostReady=False,buildReady=False,deploymentReady=False,
                serverChanged=False,filesExtracted=0,imageLoaded=False,workspaceReusable=False,
                runtimeConfigDisclosed=False,privateScratchWrites=True)
    budget=index=database=payload_db=None;writers=[]
    try:
        require(tag is None or type(tag)is str and re.fullmatch(r'ido-flat-local:[a-z0-9][a-z0-9-]{0,63}',tag),'FLAT_TAG_SCOPE','input')
        work=Path(workspace);budget=Budget(work,limits,cancelled)
        original_identity=file_identity(source);wrapped=Reader(source,budget)
        idx=work/'index';idx.mkdir(mode=0o700)
        index=CatalogIndex(idx,index_limits,cancelled)
        inspection=A.inspect_archive(wrapped,binding,remaining_archive_limits(budget,archive_limits),cancelled,event_sink=index)
        report['sourceInspection']=inspection;budget.decoded(inspection['expandedBytesRead'])
        if inspection['status']!='archive-inventory-verified':
            raise A.Refused(inspection.get('code','FLAT_SOURCE_FEATURES_UNSUPPORTED'),inspection.get('reasonCategory','unsupported-feature'))
        require(index.completed==inspection['layerCount'],'FLAT_SOURCE_LAYER_COUNT_MISMATCH')
        require(index.root_explicit,'FLAT_ROOT_OR_LAYER_METADATA_REQUIRED','unsupported-feature')
        tree=index.seal(inspection);config=A.json_value(index.config_raw,4*1024**2)
        runtime_config(config);index.close();index=None
        index_pin=digest_file(idx/'tree.sqlite',budget);database=ro_database(idx/'tree.sqlite')
        require(dict(database.execute('SELECT name,value FROM state')).get('archiveSha256')==inspection['archiveSha256'],'FLAT_INDEX_SOURCE_BINDING')
        total=database.execute("SELECT coalesce(sum(size),0) FROM nodes WHERE kind='file'").fetchone()[0]
        require(total<=budget.limits['payloadBytes'],'FLAT_PAYLOAD_SIZE_LIMIT','resource')
        planned=0
        for row,primary in rows(database):
            info=header(row,primary);planned+=len(info.tobuf(tarfile.PAX_FORMAT,'utf-8','strict'))+info.size+(-info.size)%512
        planned=((planned+1024+tarfile.RECORDSIZE-1)//tarfile.RECORDSIZE)*tarfile.RECORDSIZE
        require(planned<=budget.limits['layerBytes'],'FLAT_PLANNED_LAYER_LIMIT','resource')
        require(shutil.disk_usage(work).free>=total+2*planned+budget.limits['freeReserveBytes'],
                'FLAT_PLANNED_DISK_RESERVE','resource')
        payload_db=sqlite3.connect(work/'payload.sqlite',isolation_level=None)
        payload_db.execute('PRAGMA journal_mode=DELETE');payload_db.execute('PRAGMA synchronous=FULL')
        payload_db.execute('PRAGMA cache_size=-8192');payload_db.execute('PRAGMA mmap_size=0')
        payload_db.execute('PRAGMA max_page_count=32768')
        payload_db.execute('CREATE TABLE payload(inode INTEGER PRIMARY KEY,offset INTEGER,size INTEGER,sha TEXT)')
        payload=Writer(work/'payload.bin',budget,budget.limits['payloadBytes']);writers.append(payload)
        live_inodes=collect(wrapped,database,payload_db,payload,budget);payload.close()
        require(payload.count==total,'FLAT_PAYLOAD_TOTAL_MISMATCH')
        require(digest_file(idx/'tree.sqlite',budget)==index_pin,'FLAT_INDEX_CHANGED')
        wrapped.seek(0);source_digest=hashlib.sha256()
        while True:
            raw=wrapped.read(A.CHUNK)
            if not raw:break
            source_digest.update(raw)
        require(source_digest.hexdigest()==inspection['archiveSha256'] and file_identity(source)==original_identity,'FLAT_SOURCE_CHANGED')
        layer=Writer(work/'layer.tar',budget,budget.limits['layerBytes']);writers.append(layer)
        emit_layer(database,payload_db,work/'payload.bin',layer,budget);layer.close()
        require(layer.count==planned,'FLAT_LAYER_SIZE_PLAN_MISMATCH')
        output=Writer(work/'image.oci.tar',budget,budget.limits['ociBytes']);writers.append(output)
        output_binding=package(config,layer.proof(),work/'layer.tar',output,tag,budget);output.close()
        require(digest_file(idx/'tree.sqlite',budget)==index_pin,'FLAT_INDEX_CHANGED')
        roundtrip=work/'roundtrip';roundtrip.mkdir(mode=0o700)
        with (work/'image.oci.tar').open('rb') as stream:
            projected=T.project_archive(Reader(stream,budget),output_binding,roundtrip,index_limits,
                                        remaining_archive_limits(budget,archive_limits),cancelled)
        report['outputProjection']=projected
        budget.decoded(projected.get('archive',{}).get('expandedBytesRead',0))
        require(projected['treeProjectionComplete'] and projected['treeSha256']==tree['treeSha256'],
                'FLAT_STATIC_TREE_ROUNDTRIP_MISMATCH')
        wrapped.seek(0);final_source_digest=hashlib.sha256()
        while True:
            raw=wrapped.read(A.CHUNK)
            if not raw:break
            final_source_digest.update(raw)
        require(final_source_digest.hexdigest()==inspection['archiveSha256'] and file_identity(source)==original_identity,
                'FLAT_SOURCE_CHANGED')
        budget.guard(True)
        report.update(status='local-flatten-artifact-complete-not-host',artifactComplete=True,
                      sourceTree=tree,staticArchiveTreeRoundTripEqual=True,rootArchiveMetadataRoundTripEqual=True,
                      runtimeConfigExact=True,runtimeConfigSha256=binding['configSha256'],argsEscaped=output_binding['argsEscaped'],
                      changedConfigDocumentFields=['rootfs','history'],sourceLayers=inspection['layerCount'],outputLayers=1,
                      sourceIndexPin=index_pin,payload=payload.proof(),liveFileInodesCollected=live_inodes,
                      layer=layer.proof(),ociArchive=output.proof(),outputBinding=output_binding)
    except A.Refused as error:
        report.update(code=error.code,reasonCategory=error.category)
    except (OSError,sqlite3.Error,ValueError,TypeError,KeyError,decimal.InvalidOperation,OverflowError):
        report.update(code='FLAT_IO_OR_UNSUPPORTED_INPUT',reasonCategory='resource-or-input')
    finally:
        cleanup=[]
        for value in writers:
            try:value.close()
            except (OSError,A.Refused):
                try:value.stream.close()
                except OSError:pass
                cleanup.append('FLAT_OUTPUT_CLOSE_FAILED')
        for value in (database,payload_db):
            if value:
                try:value.close()
                except sqlite3.Error:cleanup.append('FLAT_DATABASE_CLOSE_FAILED')
        if index:
            try:index.close()
            except sqlite3.Error:cleanup.append('FLAT_INDEX_CLOSE_FAILED')
        if cleanup:report.update(status='flatten-artifact-refused',artifactComplete=False,cleanupErrors=cleanup)
        if budget:report.update(actualReadBytes=budget.read_bytes,actualDecodedBytes=budget.decoded_bytes,
                                actualOutputWriteBytes=budget.write_bytes,scratchBytesHighWater=budget.scratch_peak,
                                elapsedSeconds=round(time.monotonic()-budget.started,3))
    return report
