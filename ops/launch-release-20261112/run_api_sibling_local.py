"""Real Docker rehearsal with an explicitly substituted local parent/authority.

Never connects to a remote daemon. No production IDs or receipts are emitted.
"""
import argparse,base64,gzip,hashlib,json,os,re,sys,uuid
from pathlib import Path
import api_image_context as C
from api_image_build import archive,build,canonical,record,single
from image_command import Command

PARENT='sha256:81da1e016fa023680dc196d2244b721b4c73668e6d90ae5c90ac914498b9018b'
DOCKER='C:/Program Files/Docker/Docker/resources/bin/docker.exe'
def main():
 p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);a=p.parse_args()
 C.require(sys.platform=='win32','LOCAL_WINDOWS_ONLY');a.out=a.out.resolve();a.out.mkdir(exist_ok=False)
 env=os.environ.copy()
 for key in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','BUILDX_BUILDER','BUILDKIT_HOST'):env.pop(key,None)
 command=Command([DOCKER,'--context','desktop-linux'],env)
 context=single(command(['context','inspect','desktop-linux']))
 C.require(context['Endpoints']['docker']['Host'] in ('npipe:////./pipe/dockerDesktopLinuxEngine','npipe:////./pipe/docker_engine'),'LOCAL_ENDPOINT')
 builder=command(['buildx','inspect','desktop-linux']).decode()
 C.require(re.findall(r'^Driver:\s*(\S+)\s*$',builder,re.M)==['docker'] and re.findall(r'^Endpoint:\s*(\S+)\s*$',builder,re.M)==['desktop-linux'],'LOCAL_BUILDER')
 job_id=uuid.uuid4().hex;job=a.out/'candidate';job.mkdir();here=Path(__file__).resolve().parent
 original={n:base64.b85decode(v) for n,v in json.loads(gzip.decompress((here/'api-image-inputs/original-context.fixture.json.gz').read_bytes())).items()}
 C.require(C.sha(C.canonical(C.inventory(original)))==C.P.ORIGINAL_CONTEXT_SHA,'FIXTURE_CONTEXT')
 parent=single(command(['image','inspect',PARENT]));C.require(parent['Id']==PARENT,'LOCAL_PARENT')
 parent_tag='ido-launch0149-fixture-parent:'+job_id;old_tag='ido-launch0149-fixture-old:'+job_id
 live_name='ido-launch0149-fixture-live-'+job_id
 record(a.out,'fixture',dict(jobId=job_id,parent=PARENT,parentTag=parent_tag,oldTag=old_tag,liveName=live_name,productionHostVerified=False,authoritySubstituted=True,parentSubstituted=True))
 command(['image','tag',PARENT,parent_tag]);old_context=dict(original)
 old_context['Dockerfile']=old_context['Dockerfile'].replace(b'ido-unified-api-parent:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7',parent_tag.encode()).replace(b'sha256:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7',PARENT.encode())
 archive(old_context,a.out/'old-context.tar')
 command(['build','--builder=desktop-linux','--pull=false','--network=none','--progress=plain','--iidfile',str(a.out/'old.id'),'--tag',old_tag,'-'],input_file=a.out/'old-context.tar',seconds=1200,limit=8*1024*1024,log=a.out/'old-build.log')
 old=single(command(['image','inspect',old_tag]));record(a.out,'old-image',dict(id=old['Id'],layers=len(old['RootFS']['Layers'])))
 command(['run','--detach','--name',live_name,'--label','io.ido.launch0149.fixture='+job_id,'--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt','no-new-privileges','--entrypoint','node',old['Id'],'-e','setInterval(()=>{},10000)'])
 def fixture_authenticate():
  return dict(report=dict(baselineAuthenticated=True,fullRuntimeTreeVerified=True,apiImage=old['Id'],apiParentImage=PARENT,apiRecordedLayers=len(old['RootFS']['Layers']),evidenceScope='local-fixture-only'),context=original)
 proof=build(authenticate=fixture_authenticate,command=command,compiler=C,bundle=(here/'api-image-inputs/api-candidate.json.gz').read_bytes(),job=job,job_id=job_id,api_container=live_name,builder='desktop-linux',scope='local-parent-and-authority-fixtures')
 # Successful-run cleanup checks exact ownership. Failures preserve all resources
 # for inspection and a separate, explicit cleanup action.
 live=single(command(['container','inspect',live_name]));C.require(live['Image']==old['Id'] and live['Config']['Labels'].get('io.ido.launch0149.fixture')==job_id,'CLEANUP_OWNER')
 command(['container','rm','--force',live['Id']])
 for tag,expected in ((proof['candidateTag'],proof['candidateImage']),(old_tag,old['Id']),('ido-launch0149-api-parent:'+job_id,PARENT),(parent_tag,PARENT)):
  C.require(single(command(['image','inspect',tag]))['Id']==expected,'CLEANUP_TAG');command(['image','rm',tag])
 C.require(single(command(['image','inspect',PARENT]))['Id']==PARENT,'SOURCE_PRESERVED')
 remaining=command(['container','ls','--all','--quiet','--filter','label=io.ido.launch0149.api-build='+job_id])
 C.require(remaining.strip()==b'','PROBES_REMAIN')
 record(a.out,'cleanup',dict(status='owned-local-resources-cleaned',sourceParentPreserved=True,automaticFailureCleanup=False))
 print(json.dumps(proof))
if __name__=='__main__':main()
