"""Same builder path, fixed local 24-layer mirror and explicit authority fixture."""
import argparse,base64,hashlib,importlib.util,json,os,sys,uuid
from pathlib import Path
import agent_image_context as C
import agent_image_build as B
import agent_runtime_check as R
from image_command import Command
from api_image_build import single,record

SOURCE='sha256:65628631586afd191c189ac0477e3eebd592ba7cca2d18a224fc6c6899859c69'
DOCKER='C:/Program Files/Docker/Docker/resources/bin/docker.exe'
def module(here,name):
 spec=importlib.util.spec_from_file_location(name,here/(name+'.py'));value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
def main():
 p=argparse.ArgumentParser();p.add_argument('--out',required=True,type=Path);a=p.parse_args()
 C.require(sys.platform=='win32','LOCAL_WINDOWS_ONLY');here=Path(__file__).resolve().parent;job=a.out.resolve();job.mkdir(exist_ok=False)
 capture=module(here,'capture_local_archive');flatten=module(here,'flatten_image')
 # Restrict only this just-created, still-empty job directory before saving an
 # image. Never change an existing directory or relax the original ACL check.
 C.require(not any(job.iterdir()) and not job.is_symlink(),'NEW_PRIVATE_DIRECTORY')
 quoted=str(job).replace("'","''")
 acl_script="$ErrorActionPreference='Stop'\n$taskSid=[Security.Principal.WindowsIdentity]::GetCurrent().User\n$taskAcl=New-Object Security.AccessControl.DirectorySecurity\n$taskAcl.SetOwner($taskSid)\n$taskAcl.SetAccessRuleProtection($true,$false)\nforeach($taskIdentity in @($taskSid.Value,'S-1-5-18','S-1-5-32-544')){$taskRule=New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($taskIdentity)),'FullControl','ContainerInherit,ObjectInherit','None','Allow');$taskAcl.AddAccessRule($taskRule)}\n[IO.Directory]::SetAccessControl('"+quoted+"',$taskAcl)"
 Command(['C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe','-NoProfile','-NonInteractive','-EncodedCommand'],os.environ)([base64.b64encode(acl_script.encode('utf-16-le')).decode()],seconds=20,limit=8192)
 capture.private_windows_directory(job)
 env=os.environ.copy()
 for key in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','BUILDX_BUILDER','BUILDKIT_HOST'):env.pop(key,None)
 prefix=[DOCKER,'--context','desktop-linux'];command=Command(prefix,env);capture.ENV=env
 context=single(command(['context','inspect','desktop-linux']));C.require(context['Endpoints']['docker']['Host']=='npipe:////./pipe/dockerDesktopLinuxEngine','LOCAL_ENDPOINT')
 job_id=uuid.uuid4().hex;name='ido-launch0149-agent-fixture-'+job_id
 source=single(command(['image','inspect',SOURCE]));C.require(source['Id']==SOURCE and len(source['RootFS']['Layers'])==24,'LOCAL_SOURCE')
 record(job,'fixture',dict(jobId=job_id,sourceImage=SOURCE,liveName=name,hostAuthoritySubstituted=True,hostSourceImageSubstituted=True,sourcePins={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in here.glob('*.py') if p.name in ('agent_image_context.py','agent_image_pins.py','agent_image_build.py','agent_runtime_check.py','run_agent_image_local.py','archive_inspector.py','archive_tree.py','flatten_image.py','capture_local_archive.py','tree_runtime_probe.py','dependency_probe.py','capability_probe.py','image_command.py','api_image_build.py')}))
 command(['run','--detach','--name',name,'--label','io.ido.launch0149.agent-fixture='+job_id,'--pull=never','--network=none','--read-only','--no-healthcheck','--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000','--entrypoint=python',SOURCE,'-I','-B','-c','import time;time.sleep(86400)'])
 def authenticate():return dict(report=dict(baselineAuthenticated=True,fullRuntimeTreeVerified=True,agentImage=SOURCE,evidenceScope='fixed-local-mirror-fixture'))
 def stream(args,output,limit,seconds,input_path=None):
  with open(output,'xb') as dst:
   if input_path:
    with open(input_path,'rb') as src:result=capture.capture([*prefix,*args],dst,limit,seconds,input_file=src)
   else:result=capture.capture([*prefix,*args],dst,limit,seconds)
  record(job,output.name+'-capture',result);C.require(result['code']=='LOCAL_SAVE_COMPLETE','STREAM_FAILED')
  return result
 probes={n:(here/n).read_bytes() for n in ('tree_runtime_probe.py','dependency_probe.py','capability_probe.py')}
 proof=B.build(authenticate=authenticate,command=command,stream=stream,compiler=C,flatten=flatten,runtime_check=R,bundle=(here/'agent-image-inputs/candidate.json.gz').read_bytes(),probes=probes,job=job,job_id=job_id,agent_container=name,builder='desktop-linux',scope='local-24-layer-mirror-and-authority-fixture')
 live=single(command(['container','inspect',name]));C.require(live['Image']==SOURCE and live['Config']['Labels'].get('io.ido.launch0149.agent-fixture')==job_id,'CLEANUP_OWNER');command(['container','rm','--force',live['Id']])
 for tag,image in ((proof['candidateTag'],proof['candidateImage']),(proof['flatTag'],proof['flatImage'])):
  C.require(single(command(['image','inspect',tag]))['Id']==image,'CLEANUP_TAG');command(['image','rm',tag])
 C.require(single(command(['image','inspect',SOURCE]))['Id']==SOURCE,'SOURCE_PRESERVED')
 C.require(command(['container','ls','--all','--quiet','--filter','label=io.ido.launch0149.agent-build='+job_id]).strip()==b'','PROBE_REMAINS')
 record(job,'cleanup',dict(status='local-owned-resources-cleaned',originalSourcePreserved=True,privateScratchRetained=True))
 print(json.dumps(proof));return 0
if __name__=='__main__':sys.exit(main())
