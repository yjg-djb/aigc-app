"""Sealed recommendation-only overlay on the last observed live photo image."""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT=Path(__file__).resolve().parents[2]
PARENT_SOURCE='3504cb7ebf0417153da4daab386bfe8977ac20a6'
PARENT_IMAGE='sha256:b6d7467e266a422397a23c32d677cac2c14c99b35df47547d015938ce62ea4f9'
PARENT_MANIFEST='4cabf2f06047fad51c6d9e0a9044cb2a96126ac22600a493cd29ec1d5b0709ba'
FEATURE='93d1177402dfb98ed30a0793001a97b095d7cb92'
EXPECTED_PATHS={
 'server/api/routes/content-community-routes.ts','server/bootstrap.mjs','server/context/content-recommendation.ts',
 'server/orchestration/content-community-service.ts','server/storage/postgres/content-community-repository.ts',
 'server/storage/postgres/content-recommendation-repository.ts','server/storage/postgres/content-recommendation-schema.ts',
}
spec=importlib.util.spec_from_file_location('feed_photo_parent',ROOT/'ops/studio-personal-photo/prepare-image.py')
P=importlib.util.module_from_spec(spec);spec.loader.exec_module(P)
sha,pin,canonical,blob=P.sha,P.pin,P.canonical,P.blob


def require(ok,code='FEED_RECOMMENDATIONS_EXPORT_REFUSED'):
 if not ok:raise ValueError(code)


def parent_source():
 files,source,_,parent=P.assemble(PARENT_SOURCE)
 manifest=files['payload/photo-compat-source.json']
 require(sha(manifest)==PARENT_MANIFEST,'FEED_RECOMMENDATIONS_PARENT_CHANGED')
 return {**parent,'photo-compat-source.json':manifest},source


def patched_source(parent):
 previous=subprocess.check_output(['git','rev-parse',FEATURE+'^'],cwd=ROOT).decode().strip()
 changes=subprocess.check_output(['git','diff','--name-status',previous,FEATURE,'--','server'],cwd=ROOT).decode().splitlines()
 result=dict(parent);touched=set()
 for line in changes:
  kind,name=line.split('\t');require(name in EXPECTED_PATHS and kind in ('A','M'),'FEED_RECOMMENDATIONS_SCOPE')
  after=blob(FEATURE,name)
  if kind=='A':
   require(name not in result,'FEED_RECOMMENDATIONS_NEW_FILE_OCCUPIED');result[name]=after
  else:result[name]=P.P.transplant(result[name],blob(previous,name),after)
  touched.add(name)
 require(touched==EXPECTED_PATHS,'FEED_RECOMMENDATIONS_PATCH_MISSING')
 return result


def assemble(commit):
 parent,source=parent_source();updated=patched_source(parent)
 updated['verify-feed-recommendations-image.mjs']=blob(commit,'ops/feed-recommendations/verify-image.mjs')
 updated['scripts/content-recommendation-schema.mjs']=blob(FEATURE,'scripts/content-recommendation-schema.mjs')
 count=sum(n.startswith('server/') for n in updated);require(count==548,'FEED_RECOMMENDATIONS_SERVER_COUNT')
 manifest=canonical(dict(format='ido-feed-recommendations-overlay-v1',sourceCommit=commit,featureCommit=FEATURE,
  parentImage=PARENT_IMAGE,parentPhotoManifestSha256=PARENT_MANIFEST,serverFiles=count,
  patches={n:dict(before=pin(parent[n]) if n in parent else None,after=pin(updated[n])) for n in sorted(EXPECTED_PATHS)},
  files={n:pin(b) for n,b in sorted(updated.items())},schemaTables=3,nativeChanges=0,paymentProviderChanges=0,
  runtimeFlag='CONTENT_RECOMMENDATIONS_ENABLED',runtimeFlagDefault=False))
 source_sha=sha(manifest);payload={n:b for n,b in updated.items() if parent.get(n)!=b}
 payload['feed-recommendations-source.json']=manifest
 alias='ido-feed-recommendations-parent:'+PARENT_IMAGE[7:]
 labels={'io.ido.feed-recommendations.source-commit':commit,'io.ido.feed-recommendations.source-manifest':source_sha,'io.ido.feed-recommendations.parent-image':PARENT_IMAGE}
 dockerfile=f'FROM {alias}\nUSER root\n'
 for name in sorted(payload):dockerfile+=f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
 dockerfile+=f'USER 1000:1000\nRUN node /app/verify-feed-recommendations-image.mjs {source_sha}\n'
 dockerfile+='LABEL '+' '.join(k+'="'+v+'"' for k,v in labels.items())+'\n'
 files={'payload/'+n:b for n,b in payload.items()};files['Dockerfile']=dockerfile.encode()
 files['inputs.json']=canonical(dict(format='ido-feed-recommendations-image-inputs-v1',sourceCommit=commit,
  featureCommit=FEATURE,sourceSha256=source_sha,parentImage=PARENT_IMAGE,parentAlias=alias,labels=labels,
  serverFiles=count,patchedServerFiles=7,files={n:pin(b) for n,b in sorted(files.items())}))
 return files,source,parent,updated


def export(commit,destination):
 files,source,_,_=assemble(commit)
 contents={'context/'+n:b for n,b in files.items()};contents['build-image.py']=blob(commit,'ops/feed-recommendations/build-image.py')
 packed=source.tar_bytes(contents);archive_sha=sha(packed);inputs_sha=sha(files['inputs.json'])
 unit='ido-feed-recommendations-image-'+commit[:12];directory='/var/tmp/'+unit
 filename='feed-recommendations-server-20261008-v1.tar.gz'
 launcher=blob(commit,'ops/feed-recommendations/launch-template.py').decode()
 for key,value in dict(ARCHIVE='/home/ecs-user/'+filename,ARCHIVE_SHA=archive_sha,ARCHIVE_BYTES=len(packed),UNIT=unit,INPUTS_SHA=inputs_sha).items():
  marker=key+' = None';require(launcher.count(marker)==1);launcher=launcher.replace(marker,key+' = '+repr(value))
 compile(launcher,'feed-image-launcher','exec')
 command="# 将 "+filename+" 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n# 本步只构建服务器镜像；不切换服务、不写数据库、不构建 APP。\nsudo -n python3 -I -B - <<'IDO_FEED_IMAGE'\n"+launcher+"\nIDO_FEED_IMAGE\n"
 progress=f"sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 8 {directory}/progress.log\n"
 report=dict(sourceCommit=commit,featureCommit=FEATURE,parentImage=PARENT_IMAGE,archiveSha256=archive_sha,
  archiveBytes=len(packed),inputsSha256=inputs_sha,sourceManifestSha256=json.loads(files['inputs.json'])['sourceSha256'],
  unit=unit,receipt=directory+'/receipt.json',serverExecuted=False,serverDeploymentPending=True,mobileBuilds=0,
  databaseWrites=0,patches=sorted(EXPECTED_PATHS))
 out=Path(destination);out.mkdir(parents=True,exist_ok=True)
 for name,raw in {filename:packed,'01准备推荐服务器镜像.txt':command.encode(),'02查看镜像结果.txt':progress.encode(),'image-handoff.json':json.dumps(report,indent=2).encode()}.items():
  path=out/name;require(not path.exists() or path.read_bytes()==raw,'FEED_RECOMMENDATIONS_EXPORT_EXISTS');path.write_bytes(raw)
 return report


if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('destination')
 args=parser.parse_args();print(json.dumps(export(args.commit,args.destination)))
