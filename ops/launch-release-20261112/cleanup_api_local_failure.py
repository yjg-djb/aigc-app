"""Explicit local failure cleanup; never converts a failed build into a pass."""
import argparse,json,os,re,sys
from pathlib import Path
from api_image_build import require,single,record
from image_command import Command
from run_api_sibling_local import DOCKER,PARENT
def main():
 p=argparse.ArgumentParser();p.add_argument('--run',type=Path,required=True);a=p.parse_args()
 require(sys.platform=='win32','LOCAL_ONLY');r=a.run.resolve();v=json.loads((r/'fixture.json').read_bytes());job_id=v['jobId']
 require(re.fullmatch('[a-f0-9]{32}',job_id) is not None and v['parent']==PARENT,'CLEANUP_FIXTURE')
 env=os.environ.copy()
 for key in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','BUILDX_BUILDER','BUILDKIT_HOST'):env.pop(key,None)
 cmd=Command([DOCKER,'--context','desktop-linux'],env)
 require(single(cmd(['context','inspect','desktop-linux']))['Endpoints']['docker']['Host'] in ('npipe:////./pipe/dockerDesktopLinuxEngine','npipe:////./pipe/docker_engine'),'LOCAL_ENDPOINT')
 old=json.loads((r/'old-image.json').read_bytes())['id'];candidate=(r/'candidate/image.id').read_text().strip()
 require(all(re.fullmatch('sha256:[a-f0-9]{64}',x) is not None for x in (old,candidate)),'CLEANUP_IDS')
 live=single(cmd(['container','inspect','ido-launch0149-fixture-live-'+job_id]));require(live['Image']==old and live['Config']['Labels'].get('io.ido.launch0149.fixture')==job_id,'CLEANUP_OWNER')
 cmd(['container','rm','--force',live['Id']])
 probe_ids=cmd(['container','ls','--all','--quiet','--no-trunc','--filter','label=io.ido.launch0149.api-build='+job_id]).decode().split()
 for cid in probe_ids:
  probe=single(cmd(['container','inspect',cid]));require(probe['Image']==candidate and probe['Config']['Labels'].get('io.ido.launch0149.api-build')==job_id and probe['Name'].startswith('/ido-launch0149-api-probe-'+job_id+'-'),'CLEANUP_PROBE');cmd(['container','rm','--force',cid])
 for tag,expected in (('ido-launch0149-api:'+job_id,candidate),('ido-launch0149-fixture-old:'+job_id,old),('ido-launch0149-api-parent:'+job_id,PARENT),('ido-launch0149-fixture-parent:'+job_id,PARENT)):
  require(single(cmd(['image','inspect',tag]))['Id']==expected,'CLEANUP_TAG');cmd(['image','rm',tag])
 require(single(cmd(['image','inspect',PARENT]))['Id']==PARENT,'SOURCE_PRESERVED')
 value=dict(status='failed-case-owned-resources-cleaned-after-inspection',jobId=job_id,failurePreserved=True,automaticRecoveryPassed=False,sourceParentPreserved=True)
 record(r,'manual-cleanup',value);print(json.dumps(value))
if __name__=='__main__':main()
