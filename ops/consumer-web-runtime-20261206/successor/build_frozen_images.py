"""Build offline release images from a single immutable Git commit and verified runtime bases."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile

BASE_COMMIT = "5b8f22741c25ff07b4ed0a75aa5667d47695ba01"
NODE_BASE = "sha256:d4df9fab3e00817359dedaf863ae78c11995a3076e7fbc442c44cdb15f3e69c8"
PYTHON_BASE = "sha256:4068e241aadb547419449b23b1217d6e528d1f880fa6c77bd9c970ab4162f83a"
PY_DIR = "ido-ai-engine/backend/app/"
PY_FILES = ("config/settings.py","main.py","memory/dependencies.py","memory/creative_profiles.py","models/dependencies.py","models/invocations.py")
DB_SCRIPTS = ("consumer-release-database-plan","schema-install-target","content-mutation-receipt-schema","content-recommendation-schema","order-reviews-schema",
              "saved-creations-reader-schema","content-viewer-blocks-schema","account-deletion-runtime-schema","public-catalog-runtime-schema","order-maintenance-schema")
PARSER = argparse.ArgumentParser(description=__doc__)
PARSER.add_argument("--repository",required=True,type=Path)
PARSER.add_argument("--commit",required=True)
PARSER.add_argument("--receipt",required=True,type=Path)
PARSER.add_argument("--check-inputs",action="store_true",help="Check Git inputs and baseline compatibility without invoking Docker.")
opts=PARSER.parse_args()
repo=opts.repository.resolve(strict=True)
revision=opts.commit
if not re.fullmatch("[0-9a-f]{40}",revision):
    raise ValueError("A complete lowercase Git commit is required")
env={k:v for k,v in os.environ.items() if not k.upper().startswith(("DOCKER_","GIT_"))}
def git(*args,**kwargs):
    return subprocess.run(["git","--no-replace-objects",*args],cwd=repo,env=env,capture_output=True,check=True,**kwargs).stdout
assert git("rev-parse","--verify",revision+"^{commit}").decode().strip()==revision
git("merge-base","--is-ancestor",BASE_COMMIT,revision)
epoch=int(git("show","-s","--format=%ct",revision).decode().strip())
if git("diff","--name-only","--no-renames",BASE_COMMIT,revision,"--","package.json","pnpm-lock.yaml","ido-ai-engine/backend/requirements*","ido-ai-engine/backend/pyproject.toml","ido-ai-engine/backend/uv.lock").strip():
    raise ValueError("Runtime dependencies differ; pinned bases require a new dependency build")
python_diff=set(git("diff","--name-only","--no-renames",BASE_COMMIT,revision,"--",PY_DIR).decode().splitlines())
if not python_diff.issubset({PY_DIR+p for p in PY_FILES}):
    raise ValueError("Additional Python runtime files require review")

def git_files(*roots):
    tree=git("ls-tree","-rz","--full-tree",revision,"--",*roots)
    items=[]
    for line in tree.split(b"\0"):
        if not line:continue
        meta,raw_path=line.split(b"\t",1);mode,kind,obj=meta.split();path=raw_path.decode()
        if mode not in (b"100644",b"100755") or kind!=b"blob" or not re.fullmatch(r"[A-Za-z0-9_./@+-]+",path) or ".." in path.split("/"):
            raise ValueError("Unexpected release file mode or name: "+path)
        items.append((path,obj))
    stream=io.BytesIO(git("cat-file","--batch",input=b"".join(obj+b"\n" for _,obj in items)))
    result={}
    for path,obj in items:
        hashed,kind,size=stream.readline().split()
        assert hashed==obj and kind==b"blob"
        content=stream.read(int(size));assert len(content)==int(size) and stream.read(1)==b"\n"
        result[path]=content
    assert not stream.read(1)
    return result

def sha(data):return hashlib.sha256(data).hexdigest()
def inventory(files):return {name:sha(data) for name,data in sorted(files.items())}
def canonical(value):return json.dumps(value,ensure_ascii=True,sort_keys=True,separators=(",",":")).encode()
related=tuple("scripts/"+f+".mjs" for f in DB_SCRIPTS)+("ops/consumer-web-runtime-20261206/order-maintenance-functions.sql",)
node=git_files("server","shared",*related)
python=git_files(*(PY_DIR+p for p in PY_FILES))
if "server/successor-role-start.mjs" not in node or len(python)!=len(PY_FILES):
    raise ValueError("Candidate commit is missing its fixed entry or Python sources")
if not any(n.startswith("shared/") for n in node):raise ValueError("Shared runtime data missing")
if not set(related).issubset(node):raise ValueError("Missing database release client in approved commit")
py_mapped={n[len(PY_DIR):]:content for n,content in python.items()}
si=inventory(node);pi=inventory(py_mapped)
report=dict(classification="commit-pinned-release",repositoryBase=revision,repositoryTree=git("rev-parse",revision+"^{tree}").decode().strip(),
            commitTime=epoch,serverPayloadSha256=sha(canonical(si)),pythonSourceDigest=sha(canonical(pi)),nodeBase=NODE_BASE,pythonBaseline=PYTHON_BASE,
            nodeFileCount=len(node),pythonFiles=list(PY_FILES),checkoutBytesUsed=False,serverImageVerified=False,pythonImageVerified=False)
if opts.check_inputs:
    print(json.dumps(report));raise SystemExit(0)
def docker(*args,**kwargs):
    return subprocess.run(["docker","--context","desktop-linux",*args],env=env,capture_output=True,check=True,**kwargs).stdout
if json.loads(docker("context","inspect","desktop-linux"))[0]["Endpoints"]["docker"]["Host"]!="npipe:////./pipe/dockerDesktopLinuxEngine":
    raise ValueError("The local Linux image builder is required")
def inspect(img):return json.loads(docker("image","inspect",img))[0]
def base_image_tag(digest,prefix):
    info=inspect(digest)
    tags=[t for t in info["RepoTags"] or [] if t.startswith(prefix)]
    if info["Id"]!=digest or info["Os"]!="linux" or info["Architecture"]!="amd64" or not tags:
        raise ValueError("The pinned linux/amd64 dependency base is unavailable")
    return sorted(tags)[0]
def build(base,tag,recipe,files,label,value):
    if inspect(recipe.splitlines()[0][5:])["Id"]!=base:raise ValueError("Base tag drift")
    archive=io.BytesIO()
    with tarfile.open(fileobj=archive,mode="w") as out:
        for path,content in sorted({**files,"Dockerfile":recipe.encode()}.items()):
            entry=tarfile.TarInfo(path);entry.size=len(content);entry.mode=0o444;entry.mtime=epoch
            out.addfile(entry,io.BytesIO(content))
    docker("build","--pull=false","--network=none","--build-arg","SOURCE_DATE_EPOCH="+str(epoch),"-t",tag,"-",input=archive.getvalue(),timeout=240)
    info=inspect(tag);old=inspect(base)
    if info["Config"]["Labels"].get(label)!=value or info["Config"]["Labels"].get("org.opencontainers.image.revision")!=revision or info["RootFS"]["Layers"][:len(old["RootFS"]["Layers"])]!=old["RootFS"]["Layers"]:
        raise ValueError("Built image base or source binding mismatch")
    return info["Id"]

node_tag=base_image_tag(NODE_BASE,"ido-launch-local-api:")
py_tag=base_image_tag(PYTHON_BASE,"ido-local-real-services-agent:")
if inspect(NODE_BASE)["Config"]["User"]!="1000:1000":raise ValueError("Original Node runtime account changed")
node_recipe=("FROM "+node_tag+"\nUSER 0:0\nRUN node -e \"const fs=require('node:fs');for(const p of ['/app/server','/app/shared'])fs.rmSync(p,{recursive:true,force:false})\"\n"
             "COPY server /app/server\nCOPY shared /app/shared\nCOPY scripts /app/scripts\nCOPY ops /app/ops\nUSER 1000:1000\nLABEL org.opencontainers.image.revision="+revision+" io.ido.local.successor="+report["serverPayloadSha256"]+"\n")
node_id=build(NODE_BASE,"ido-consumer-release-node:"+revision,node_recipe,node,"io.ido.local.successor",report["serverPayloadSha256"])
py_recipe=("FROM "+py_tag+"\n"+"".join("COPY "+name+" /app/app/"+name+"\n" for name in PY_FILES)+"LABEL org.opencontainers.image.revision="+revision+" io.ido.local.python="+report["pythonSourceDigest"]+"\n")
py_id=build(PYTHON_BASE,"ido-consumer-release-python:"+revision,py_recipe,py_mapped,"io.ido.local.python",report["pythonSourceDigest"])
verify_node="""const fs=require('node:fs'),h=require('node:crypto'),ref=JSON.parse(fs.readFileSync(0));const found={};const hash=k=>h.createHash('sha256').update(fs.readFileSync(k)).digest('hex');function walk(p){for(const d of fs.readdirSync(p,{withFileTypes:true})){const k=p+'/'+d.name;if(d.isDirectory())walk(k);else if(d.isFile())found[k]=hash(k);else throw Error('unexpected image object');}}walk('server');walk('shared');for(const k of Object.keys(ref).filter(k=>k.startsWith('scripts/')||k.startsWith('ops/')))found[k]=hash(k);if(Object.keys(ref).length!==Object.keys(found).length||Object.keys(ref).some(k=>found[k]!==ref[k]))process.exit(4);console.log('SOURCE_VERIFIED');"""
verify_py="""import hashlib,json,pathlib,sys
ref=json.load(sys.stdin);assert all(hashlib.sha256((pathlib.Path('/app/app')/k).read_bytes()).hexdigest()==v for k,v in ref.items());print('SOURCE_VERIFIED')"""
for image,entry,flag,verify,expected in [(node_id,"node","-e",verify_node,si),(py_id,"python","-c",verify_py,pi)]:
    observed=docker("run","--pull=never","--rm","--read-only","--network","none","-i","--entrypoint",entry,image,flag,verify,input=canonical(expected),timeout=60)
    assert observed.strip()==b"SOURCE_VERIFIED"
report.update(imageId=node_id,pythonImageId=py_id,serverImageVerified=True,pythonImageVerified=True,workingTreeRead=False,registryPush=False)
with opts.receipt.open("x",encoding="utf-8") as out:out.write(json.dumps(report,indent=2)+"\n")
print(json.dumps(report))
