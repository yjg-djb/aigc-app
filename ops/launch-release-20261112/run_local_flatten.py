"""Fixed local 24-layer roundtrip. No host entry, pulls, application changes or paid calls."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import uuid

HERE=Path(__file__).resolve().parent
def module(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'))
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
C=module('capture_local_archive');M=module('flatten_image');O=module('run_engine_validation')
TOKEN='stage15-'+uuid.uuid4().hex[:16]
PUBLIC=HERE/('local-roundtrip-'+TOKEN)
OWN_IMAGES=[]

def check(ok,code):
    if not ok:raise RuntimeError(code)

def write(path,value):
    path.write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8',newline='\n')

def pins():
    return {p.name:dict(bytes=p.stat().st_size,sha256=hashlib.sha256(p.read_bytes()).hexdigest())
            for p in sorted(HERE.glob('*.py'))}

def memory_command(step,args):
    out=io.BytesIO()
    result=C.capture([C.DOCKER,'--context','desktop-linux',*args],out,1024**2,60,durable=False)
    O.PROCESSES.append(dict(step=step,arguments=args,sensitiveOutputDiscarded=True,**result))
    write(O.OUT/'processes.json',O.PROCESSES)
    check(result['code']=='LOCAL_SAVE_COMPLETE','ROUNDTRIP_READ_FAILED')
    return out.getvalue()

def inspect(image):
    return json.loads(memory_command('inspect-private',['image','inspect','--format',C.FORMAT,image]))

def offline(image,step,program):
    name=TOKEN+'-'+step;O.OWN_CONTAINERS.append(name)
    args=['run','--rm','--pull=never','--network=none','--read-only','--user=1000:1000','--memory=768m','--pids-limit=128',
          '--cap-drop=ALL','--security-opt=no-new-privileges','--label',O.LABEL+'='+TOKEN,'--name',name,
          '-i','--entrypoint=python',image,'-I','-B','-']
    with (HERE/program).open('rb') as source:
        path,_=O.command(step,args,1024**2,180,source)
    return json.loads(path.read_bytes())

def cleanup():
    errors=[]
    try:
        names=memory_command('owned-container-list',['ps','-a','--filter','label='+O.LABEL+'='+TOKEN,'--format','{{.Names}}']).decode().splitlines()
        check(set(names)<=set(O.OWN_CONTAINERS),'ROUNDTRIP_CONTAINER_OWNERSHIP')
        for index,name in enumerate(names):O.command('remove-owned-container-'+str(index),['container','rm','--force',name])
        check(not memory_command('owned-container-list-after',['ps','-a','--filter','label='+O.LABEL+'='+TOKEN,'--format','{{.Names}}']).strip(),
              'ROUNDTRIP_CONTAINER_REMAINS')
    except Exception:errors.append('ROUNDTRIP_CONTAINER_CLEANUP_FAILED')
    for number,item in enumerate(OWN_IMAGES):
        try:
            ids=memory_command('owned-image-presence',['image','ls','--no-trunc','--quiet']).decode().splitlines()
            if item['id'] not in ids:
                check(item.get('loadResponseComplete') is True,'ROUNDTRIP_LOAD_OUTCOME_UNKNOWN')
                continue
            value=json.loads(memory_command('owned-image-reference',['image','inspect','--format','{"id":{{json .Id}},"tags":{{json .RepoTags}}}',item['id']]))
            check(value['id']==item['id'] and set(value['tags'] or [])=={item['tag']},'ROUNDTRIP_IMAGE_OWNERSHIP')
            O.command('remove-owned-image-'+str(number),['image','rm',item['id']])
            ids=memory_command('image-list-after-removal',['image','ls','--no-trunc','--quiet']).decode().splitlines()
            check(item['id'] not in ids,'ROUNDTRIP_IMAGE_REMAINS')
            check(item.get('loadResponseComplete') is True,'ROUNDTRIP_LOAD_OUTCOME_UNKNOWN')
        except Exception:errors.append('ROUNDTRIP_IMAGE_CLEANUP_FAILED')
    return errors

def acquire_source(private,binding):
    """Always save the fixed cached image into this run's new owned directory."""
    source=private/'source.tar'
    args=[C.DOCKER,'--context','desktop-linux','image','save',C.IMAGE]
    stream=source.open('xb')
    saved=None
    try:
        saved=C.capture(args,stream,M.A.DEFAULT_LIMITS['archiveBytes'],M.A.DEFAULT_LIMITS['seconds'])
    finally:
        try:stream.close()
        except Exception:
            if saved is not None:
                saved['cleanupErrors'].append('LOCAL_SAVE_FILE_CLOSE_FAILED')
                saved['code']='LOCAL_SAVE_CLEANUP_FAILED'
    if saved is None:raise RuntimeError('ROUNDTRIP_SOURCE_SAVE_FAILED')
    write(private/'save-process.json',dict(arguments=args,**saved))
    check(saved['code']=='LOCAL_SAVE_COMPLETE','ROUNDTRIP_SOURCE_SAVE_FAILED')
    check(binding==C.binding(),'ROUNDTRIP_SOURCE_IMAGE_CHANGED')
    write(private/'source-binding.json',binding)
    return source,saved


def main():
    check(sys.platform=='win32' and sys.argv[1:] in ([],['--prepare-only']),'FIXED_WINDOWS_LOCAL_RUNNER_REQUIRED')
    prepare_only=sys.argv[1:]==['--prepare-only']
    PUBLIC.mkdir(exist_ok=False)
    private=Path(tempfile.mkdtemp(prefix='owned-flat-',dir=PUBLIC))
    C.private_windows_directory(private)
    O.OUT=private;O.TOKEN=TOKEN;O.LABEL='io.ido.flatten-local';O.PROCESSES=[];O.OWN_CONTAINERS=[]
    source_pins=pins()
    report=dict(status='local-roundtrip-incomplete',scope='fixed-local-24-layer-cache-only',
                sourceImage=C.IMAGE,host167LayerArchiveVerified=False,hostReady=False,buildReady=False,deploymentReady=False,
                fullFilesystemEquivalenceVerified=False,fullLstatMetadataEquivalenceVerified=False,
                runtimeRootMetadataEquivalenceVerified=False,defaultAppCommandExecuted=False,
                paidCalls=0,businessVolumeMounts=0,mobileBuilds=0,dependencyInstalls=0,serverChanged=False,
                sourcePins=source_pins,privateScratchAclVerified=True,privateScratchRetained=True)
    try:
        context=json.loads(C.safe_command(['context','inspect','desktop-linux']))
        check(len(context)==1 and context[0].get('Name')=='desktop-linux' and
              context[0].get('Endpoints',{}).get('docker',{}).get('Host')=='npipe:////./pipe/dockerDesktopLinuxEngine',
              'ROUNDTRIP_LOCAL_CONTEXT_REQUIRED')
        binding=C.binding()
        engine=json.loads(memory_command('engine-version',['version','--format','{{json .Server}}']))
        report['localEngine']={key:engine.get(key) for key in ('Version','ApiVersion','Os','Arch')}
        if prepare_only:
            report.update(status='local-fixed-runner-prepared-not-roundtrip',
                          sourceBindingStable=binding==C.binding(),prepareOnly=True,
                          archiveSaved=False,imageLoaded=False,containersCreated=0,
                          freshSaveDefault=True,historicalScratchRequired=False)
            check(report['sourceBindingStable'],'ROUNDTRIP_SOURCE_IMAGE_CHANGED')
        else:
            source,saved=acquire_source(private,binding)
            print(json.dumps({'phase':'fresh-cached-archive-saved','bytes':saved['bytesWritten']}),flush=True)
            artifact=private/'artifact';artifact.mkdir(mode=0o700)
            tag='ido-flat-local:'+TOKEN
            with source.open('rb') as stream:result=M.flatten_archive(stream,binding,artifact,tag=tag)
            write(private/'artifact-proof.json',result)
            check(result['artifactComplete'],'ROUNDTRIP_ARTIFACT_REFUSED')
            check(result['sourceInspection']['archiveSha256']==saved['sha256'],'ROUNDTRIP_ARCHIVE_BINDING_CHANGED')
            expected=O.expected(artifact/'index/tree.sqlite')
            original,original_nlink=O.probe(C.IMAGE,'original-first')
            repeated,repeated_nlink=O.probe(C.IMAGE,'original-repeat')
            check(not original_nlink and not repeated_nlink,'ROUNDTRIP_ORIGINAL_NATIVE_NLINK_DIFFERS')
            original_comparison=O.compare_cached(expected,original,repeated)
            existing=memory_command('image-list-before-load',['image','ls','--no-trunc','--quiet']).decode().splitlines()
            output=result['outputBinding'];identifier=output['imageId']
            check(identifier not in existing and identifier!=C.IMAGE,'ROUNDTRIP_OUTPUT_IMAGE_ALREADY_EXISTS')
            check(not memory_command('tag-empty',['image','ls','--no-trunc','--quiet',tag]).strip(),'ROUNDTRIP_OUTPUT_TAG_EXISTS')
            pending=dict(id=identifier,tag=tag,loadResponseComplete=False)
            OWN_IMAGES.append(pending)
            O.command('load-flat',['image','load','--input',str(artifact/'image.oci.tar')],1024**2,180)
            pending['loadResponseComplete']=True
            value=inspect(identifier)
            check(value['id']==identifier and value['os']=='linux' and value['architecture']=='amd64' and
                  value['rootfs']['Layers']==output['diffIds'] and len(value['rootfs']['Layers'])==1,
                  'ROUNDTRIP_LOADED_ID_OR_LAYER_MISMATCH')
            check(M.A.sha(M.A.canonical(value['config']))==binding['configSha256'],'ROUNDTRIP_RUNTIME_CONFIG_CHANGED')
            escaped={'present':'ArgsEscaped' in value['config']}
            if escaped['present']:escaped['value']=value['config']['ArgsEscaped']
            check(escaped==binding['argsEscaped'],'ROUNDTRIP_ARGS_ESCAPED_CHANGED')
            after,after_nlink=O.probe(identifier,'flattened')
            check(not after_nlink,'ROUNDTRIP_FLAT_NATIVE_NLINK_DIFFERS')
            delta=O.differences(original,after)
            reference=O.differences(original,repeated)
            check(set(delta)<=set(reference)<={'etc','etc/mtab'},'ROUNDTRIP_RUNTIME_TREE_DIFFERENCE')
            for item in delta.values():
                check(item['before'] is not None and item['after'] is not None and item['before'].keys()==item['after'].keys(),
                      'ROUNDTRIP_RUNTIME_PATH_OR_FIELDS_CHANGED')
                check({key for key in item['before'] if item['before'][key]!=item['after'][key]}=={'mtimeNs'},
                      'ROUNDTRIP_RUNTIME_NON_MTIME_DIFFERENCE')
            before_dep=offline(C.IMAGE,'original-dependencies','dependency_probe.py')
            after_dep=offline(identifier,'flat-dependencies','dependency_probe.py')
            check(before_dep==after_dep and before_dep.get('status')=='local-agent-dependency-versions-verified','ROUNDTRIP_DEPENDENCIES_CHANGED')
            before_cap=offline(C.IMAGE,'original-capabilities','capability_probe.py')
            after_cap=offline(identifier,'flat-capabilities','capability_probe.py')
            check(before_cap==after_cap and before_cap.get('status')=='unified-agent-source-verified','ROUNDTRIP_EXISTING_CAPABILITIES_CHANGED')
            check(before_cap.get('databaseWrites')==0 and before_cap.get('paidCalls')==0,'ROUNDTRIP_CAPABILITY_SIDE_EFFECT')
            check(binding==C.binding(),'ROUNDTRIP_SOURCE_IMAGE_CHANGED')
            report.update(status='local-flat-roundtrip-passed-not-host',sourceBindingStable=True,
                          sourceArchiveBytes=saved['bytesWritten'],sourceArchiveSha256=saved['sha256'],
                          freshSourceArchiveSaved=True,historicalScratchRequired=False,indexAndPayloadFresh=True,
                          sourceLayers=24,outputLayers=1,outputImage=identifier,
                          artifactProofSha256=hashlib.sha256((private/'artifact-proof.json').read_bytes()).hexdigest(),
                          staticArchiveTreeRoundTripEqual=True,staticPaths=result['sourceTree']['finalPaths'],
                          rootArchiveHeaderExact=True,rootRuntimeMountMetadataCompared=False,
                          originalRuntimeComparison=original_comparison,
                          runtimeRawTreeEqual=not delta,runtimeDifferences=sorted(delta),
                          runtimeDifferenceFields=['mtimeNs'] if delta else [],
                          originalRepeatExplainsFixedRuntimeMtimeVariation=True,
                          observedVisibleAliasTopologyEqual=True,observedNativeNlinkEqualsVisibleAliases=True,
                          nativeNlinkClaimScope='only matched original/flat observed paths in this fixed local image',
                          runtimeConfigExactAfterLoad=True,argsEscapedExactAfterLoad=True,argsEscaped=escaped,
                          dependencyCheck=before_dep,existingCapabilities=before_cap,
                          artifactResources={key:result[key] for key in ('actualReadBytes','actualDecodedBytes','actualOutputWriteBytes','scratchBytesHighWater','elapsedSeconds')})
    except Exception as error:
        value=str(error)
        report.update(status='local-flat-roundtrip-refused',code=value if type(error)is RuntimeError and value.startswith('ROUNDTRIP_') and all(x.isupper() or x=='_' for x in value) else 'ROUNDTRIP_INTERNAL_OR_IO_FAILED')
    finally:
        errors=cleanup()
        report.update(cleanupErrors=errors,ownedContainersRemoved=not errors,ownedImagesRemoved=not errors,
                      sourcePinsStable=source_pins==pins(),processes=len(O.PROCESSES))
        if errors or not report['sourcePinsStable']:report['status']='local-flat-roundtrip-refused'
        write(private/'evidence.json',report);write(PUBLIC/'evidence.json',report)
    print(json.dumps(report),flush=True)
    return 0 if report['status'] in ('local-flat-roundtrip-passed-not-host','local-fixed-runner-prepared-not-roundtrip') else 1

if __name__=='__main__':sys.exit(main())
