"""Build or verify an offline candidate containing only fixed Git release files and two OCI images."""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import tempfile
import zipfile

SCOPE = "ops/consumer-web-runtime-20261206/"
HOST = SCOPE + "successor/"
EXPECTED_HOST = {
    "20-successor-inputs.conf", "derive_owner.py", "derive_role_frames.py", "entry.py",
    "fallback_plan.py", "ido-0149-scope-inputs.service", "materialize_scope.py", "public_database_binding.py",
    "recovery_action.py", "render_database_steps.mjs", "successor_contract.py", "verify_scope_layout.py", "现场切换与回退.md",
}
LATER_HOST = {"prepare_role_credentials.py", "register_database_logins.py","package_offline_candidate.py","execute_database_plan.py"}
SCRIPTS = {n + ".mjs" for n in ("consumer-release-database-plan", "schema-install-target", "content-mutation-receipt-schema",
    "content-recommendation-schema", "order-reviews-schema", "saved-creations-reader-schema", "content-viewer-blocks-schema",
    "account-deletion-runtime-schema", "public-catalog-runtime-schema", "order-maintenance-schema")}
JOB="34bcd68236c945dcaa6c181b1d505867"
HASH=re.compile("[0-9a-f]{64}")
def require(ok, why):
    if not ok:
        raise ValueError(why)
def sha(data):return hashlib.sha256(data).hexdigest()
def canonical(value):return (json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(",",":"))+"\n").encode()
def stream_sha(stream):
    h=hashlib.sha256()
    for part in iter(lambda:stream.read(1024*1024),b""):
        h.update(part)
    return h.hexdigest()
def file_sha(path):
    with path.open("rb") as handle:return stream_sha(handle)
def classify(path):
    if path.startswith("scripts/") and path[8:] in SCRIPTS:return True
    if path.startswith(HOST) and path[len(HOST):] in EXPECTED_HOST|LATER_HOST:return True
    return path.startswith(SCOPE) and bool(re.fullmatch(r"(?:(?:install|rollback|uninstall|verify)-[a-z0-9-]+|fence-release-logins|order-maintenance-functions)\.sql",path[len(SCOPE):]))
def run_git(repo,*args,input=None):
    env={k:v for k,v in os.environ.items() if not k.upper().startswith("GIT_")}
    return subprocess.run(["git","--no-replace-objects",*args],cwd=repo,env=env,input=input,capture_output=True,check=True).stdout
def sources(repo,revision):
    require(re.fullmatch("[a-f0-9]{40}",revision),"Full Git SHA required")
    require(run_git(repo,"rev-parse","--verify",revision+"^{commit}").decode().strip()==revision,"Git commit mismatch")
    tree=run_git(repo,"rev-parse",revision+"^{tree}").decode().strip()
    entries={}
    for record in run_git(repo,"ls-tree","-rz","--full-tree",revision,"--","scripts",SCOPE).split(b"\0"):
        if not record:continue
        meta,raw=record.split(b"\t",1);path=raw.decode()
        if not classify(path):continue
        mode,t,oid=meta.split()
        require(mode in {b"100644",b"100755"} and t==b"blob","Unexpected Git file type")
        entries[path]=oid
    expected={HOST+n for n in EXPECTED_HOST}|{"scripts/"+n for n in SCRIPTS}|{SCOPE+n for n in ("verify-combined-roles.sql","verify-release-heartbeat.sql","fence-release-logins.sql","order-maintenance-functions.sql")}
    require(expected<=entries.keys(),"Incomplete source controller or database plan")
    stream=io.BytesIO(run_git(repo,"cat-file","--batch",input=b"".join(oid+b"\n" for oid in entries.values())))
    assets={}
    for path,oid in entries.items():
        x,t,n=stream.readline().split();require(x==oid and t==b"blob" and int(n)<=4_000_000,"Unexpected release member")
        data=stream.read(int(n));require(stream.read(1)==b"\n","Malformed Git object stream")
        info={"sha256":sha(data),"bytes":len(data),"gitBlob":oid.decode()}
        audit_plain(path,data)
        assets[path]=(info,data)
    require(not stream.read(1),"Extra Git objects")
    return tree,assets
def audit_plain(path,data):
    private=re.search(rb"-----BEGIN (?:[A-Z0-9-]+ )?PRIVATE KEY-----[\r\n]+[A-Za-z0-9+/=]{48}", data)
    db_url=re.search(rb"postgres(?:ql)?://[^\s/:$%{'\"]{1,100}:[A-Za-z0-9+/=_-]{12,}@",data)
    require(not private and not db_url,"Credential-shaped literal in "+path)
def audit_layer(stream):
    sensitive_name=re.compile(r"(?:^|/)(?:\.env(?:\.(?:local|production|staging))?|id_(?:rsa|ecdsa|ed25519)|\.pgpass|credentials\.json|\.npmrc)$",re.I)
    private_path=re.compile(r"^(?:root|home/[^/]+)/(?:\.ssh|\.aws|\.aliyun)/|^(?:etc/credstore(?:\.encrypted)?|var/lib/postgresql/data|run/credentials|srv/ido-mobile-candidate-v1)/")
    private_suffix=re.compile(r"\.(?:p12|pfx|key|dump|backup|aesgcm|jks|cred|sqlite3?|db)$",re.I)
    with tarfile.open(fileobj=stream,mode="r|*") as layer:
        for item in layer:
            name=item.name.removeprefix("./")
            if item.isdir():continue
            if name=="usr/local/lib/node_modules/npm/.npmrc" and item.isfile() and item.size==0:continue
            require(not (sensitive_name.search(name) or private_path.search(name) or private_suffix.search(name)),
                "Image layer contains a private-data or credential pathname")
            if item.isfile() and 0<item.size<2_000_000 and (name.startswith("app/") or re.search(r"\.(?:pem|key|crt)$",name,re.I)) and "/node_modules/" not in name:
                with layer.extractfile(item) as data:audit_plain("immutable runtime image",data.read())
def inspect_images(path,build):
    roles={build["imageId"]:("node","io.ido.local.successor",build["serverPayloadSha256"]),build["pythonImageId"]:("python","io.ido.local.python",build["pythonSourceDigest"])}
    require(len(roles)==2 and all(re.fullmatch("sha256:[0-9a-f]{64}",k) for k in roles),"Image binding mismatch")
    seen=set();diff={};by_config={};evidence={}
    with tarfile.open(path,"r:") as ar:
        members=ar.getmembers()
        require(len(members)<=600 and len({m.name for m in members})==len(members),"Duplicate or excessive archive entries")
        blobs={}
        for m in members:
            if m.isdir():
                require(m.name in {"blobs","blobs/sha256"},"Unexpected image directory");continue
            require(m.isfile() and 0<=m.size<=1024**3,"Unexpected OCI member type or size")
            if m.name in {"index.json","manifest.json","oci-layout"}:continue
            require(re.fullmatch("blobs/sha256/[0-9a-f]{64}",m.name),"Unexpected OCI pathname")
            h=m.name.split("/")[-1];require(stream_sha(ar.extractfile(m))==h,"Blob hash differs")
            blobs["sha256:"+h]=m
        def metadata(name):
            m=ar.getmember(name);require(m.size<=2**21,"Excessive metadata");return json.load(ar.extractfile(m))
        def member(desc):
            digest=desc["digest"];m=blobs.get(digest);require(m is not None and m.size==desc["size"],"Incomplete OCI descriptor");seen.add(digest);return m
        def doc(desc):return metadata(member(desc).name)
        require(metadata("oci-layout")=={"imageLayoutVersion":"1.0.0"},"Unexpected image layout")
        index=metadata("index.json");refs=index["manifests"]
        require(index["schemaVersion"]==2 and len(refs)==2 and {r["digest"]for r in refs}==roles.keys(),"Wrong immutable image set")
        for ref in refs:
            role,label,source=roles[ref["digest"]];child=doc(ref);platforms=child["manifests"];linux_records=[]
            require(child["schemaVersion"]==2,"Unexpected image index")
            for platform in platforms:
                manifest=doc(platform);config=doc(manifest["config"]);layers=manifest["layers"]
                if platform.get("platform")=={"architecture":"unknown","os":"unknown"}:
                    require(platform.get("annotations",{}).get("vnd.docker.reference.type")=="attestation-manifest","Unrecognized additional image")
                    for layer in layers:require(layer["mediaType"]=="application/vnd.in-toto+json" and member(layer).size<=5*1024**2,"Unexpected provenance layer")
                    continue
                require(platform.get("platform")=={"architecture":"amd64","os":"linux"},"Unexpected platform")
                require(config["architecture"]=="amd64" and config["os"]=="linux","Unexpected actual platform")
                labels=config["config"]["Labels"];require(labels["org.opencontainers.image.revision"]==build["repositoryBase"] and labels[label]==source,"Image source labels differ")
                origin=config["rootfs"]["diff_ids"];require(len(origin)==len(layers) and len(origin)>0,"Image layer count mismatch")
                actual_config=config["config"]
                for setting in actual_config.get("Env",[]):
                    name,_,value=setting.partition("=")
                    require(not (re.search("PASSWORD|SECRET|DSN|DATABASE_URL|PRIVATE_KEY|TOKEN$",name,re.I) and value),"Embedded runtime credential")
                layer_names=[]
                for n,layer in enumerate(layers):
                    m=member(layer);layer_names.append(m.name)
                    if layer["digest"] not in diff:
                        require(layer["mediaType"] in {"application/vnd.oci.image.layer.v1.tar+gzip","application/vnd.oci.image.layer.v1.tar"},"Unexpected layer encoding")
                        with ar.extractfile(m) as compressed:
                            raw=gzip.GzipFile(fileobj=compressed) if layer["mediaType"].endswith("+gzip") else compressed
                            diff[layer["digest"]]="sha256:"+stream_sha(raw)
                        with ar.extractfile(m) as stream:audit_layer(stream)
                    require(diff[layer["digest"]]==origin[n],"Wrong uncompressed layer digest")
                name=member(manifest["config"]).name
                by_config[name]=layer_names
                linux_records.append({"imageId":ref["digest"],"platformManifest":platform["digest"],"configDigest":manifest["config"]["digest"],
                    "layers":len(layers),"sourceDigest":source,"uncompressedDigestsVerified":True})
            require(len(linux_records)==1,"Missing or duplicate linux/amd64 image");evidence[role]=linux_records[0]
        require(seen==blobs.keys(),"Unreferenced archive content")
        compatibility=metadata("manifest.json")
        require(len(compatibility)==2 and {i["Config"] for i in compatibility}==by_config.keys(),"Docker compatibility config mismatch")
        for i in compatibility:require(not i["RepoTags"] and i["Layers"]==by_config[i["Config"]],"Mutable tags or inconsistent layer list")
    return evidence
def create(repo,commit,receipt,output,exported):
    build=json.loads(receipt.read_bytes());tree,assets=sources(repo,commit)
    require(build.get("classification")=="commit-pinned-release" and build.get("repositoryBase")==commit and build.get("repositoryTree")==tree
        and build.get("workingTreeRead") is False and build.get("serverImageVerified") is True and build.get("pythonImageVerified") is True,"Unverified image-build input")
    require(not output.exists(),"Choose a new output filename")
    with tempfile.TemporaryDirectory(dir=output.parent,prefix="offline-package-") as tmp:
        temp=Path(tmp);images=exported or temp/"images.tar"
        if exported is None:
            env={k:v for k,v in os.environ.items() if not k.upper().startswith("DOCKER_")}
            context=json.loads(subprocess.check_output(["docker","context","inspect","desktop-linux"],env=env))
            require(context[0]["Endpoints"]["docker"]["Host"]=="npipe:////./pipe/dockerDesktopLinuxEngine","Expected local Docker daemon")
            subprocess.run(["docker","--context","desktop-linux","image","save","-o",str(images),build["imageId"],build["pythonImageId"]],check=True,env=env)
        evidence=inspect_images(images,build)
        manifest={"format":"ido-offline-candidate-v1","job":JOB,"commit":commit,"tree":tree,
            "build":{k:build[k] for k in ("repositoryBase","repositoryTree","imageId","pythonImageId","serverPayloadSha256","pythonSourceDigest")},
            "images":{"sha256":file_sha(images),"bytes":images.stat().st_size,"platforms":evidence},
            "files":{p:info for p,(info,_) in sorted(assets.items())}}
        pkg=temp/"release.zip"
        with zipfile.ZipFile(pkg,"x",allowZip64=True) as z:
            z.write(images,"images.tar",compress_type=zipfile.ZIP_STORED)
            z.writestr("contents.json",canonical(manifest),compress_type=zipfile.ZIP_DEFLATED)
            for name,(_,data) in sorted(assets.items()):z.writestr(name,data,compress_type=zipfile.ZIP_DEFLATED)
        publish=verify(pkg,file_sha(pkg),commit,repo,temp)
        with pkg.open("rb") as src,output.open("xb") as dst:
            import shutil
            shutil.copyfileobj(src,dst,length=1024**2)
        require(file_sha(output)==publish["sha256"],"Copy changed")
        return publish
def verify(archive,expected,commit,repo=None,temp_root=None):
    require(re.fullmatch("[0-9a-f]{40}",commit) and HASH.fullmatch(expected),"External commit and archive SHA required")
    require(file_sha(archive)==expected,"Whole-archive digest mismatch")
    with zipfile.ZipFile(archive) as z, tempfile.TemporaryDirectory(dir=temp_root) as tmp:
        allinfo=z.infolist();require(len(allinfo)<400 and len(allinfo)==len({e.filename for e in allinfo}),"Duplicate or excessive files")
        for e in allinfo:
            require(e.filename in {"images.tar","contents.json"} or classify(e.filename),"Unexpected package path")
            require(not e.is_dir() and not e.flag_bits&1 and (e.external_attr>>16)&0o170000 in (0,0o100000),"Unexpected package entry type")
            require(e.file_size<=(1024**3 if e.filename=="images.tar" else 4_000_000),"Excessive release file")
        m=json.loads(z.read("contents.json"));files=m["files"];build=m["build"]
        require(m["format"]=="ido-offline-candidate-v1" and m["commit"]==build["repositoryBase"]==commit and m["tree"]==build["repositoryTree"] and m["job"]==JOB,"Wrong release")
        require(set(z.namelist())==set(files)|{"images.tar","contents.json"} and all(classify(p) for p in files),"Declared file set differs")
        expected_host={HOST+n for n in EXPECTED_HOST};require(expected_host<=files.keys(),"Missing mandatory host operations")
        if repo:
            tree,git_files=sources(repo,commit);require(tree==m["tree"] and {p:info for p,(info,_)in git_files.items()}==files,"Source manifest differs from exact Git tree")
        for p,meta in files.items():
            raw=z.read(p);require(sha(raw)==meta["sha256"] and len(raw)==meta["bytes"] and hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()==meta["gitBlob"],"Release member content mismatch")
            audit_plain(p,raw)
        image=Path(tmp)/"checked.tar"
        with z.open("images.tar") as stream,image.open("xb") as out:
            import shutil
            shutil.copyfileobj(stream,out,length=1024**2)
        require(image.stat().st_size==m["images"]["bytes"] and file_sha(image)==m["images"]["sha256"] and inspect_images(image,build)==m["images"]["platforms"],"Invalid archived image layout")
    return {"commit":commit,"tree":m["tree"],"sha256":expected,"contentsSha256":sha(canonical(m)),"bytes":archive.stat().st_size,"sourceMembers":len(files),"metadataAndPlatform":m["images"]["platforms"],
        "absentFromThisCommit":sorted(HOST+n for n in ("prepare_role_credentials.py","register_database_logins.py") if HOST+n not in files),
        "oneExternalDigestRequired":True,"dockerLoaded":False}
def loaded_image(manifest,role,inspect):
    # Classic Docker exposes the linux config ID. Containerd-backed engines can
    # expose the OCI index ID. Both must resolve to this verified linux image.
    info=manifest["images"]["platforms"][role]
    expected={info["imageId"],info["configDigest"]}
    label="io.ido.local.successor" if role=="node" else "io.ido.local.python"
    for identifier in (info["imageId"],info["configDigest"]):
        image=inspect(identifier)
        if image is None:continue
        require(image["Id"] in expected and image["Os"]=="linux" and image["Architecture"]=="amd64" and
                image["Config"]["Labels"]["org.opencontainers.image.revision"]==manifest["commit"] and
                image["Config"]["Labels"][label]==info["sourceDigest"],"Loaded candidate does not match signed contents")
        return image["Id"]
    raise ValueError("Neither verified identifier is loaded")
def inspect_loaded_role(manifest,role):
    def inspect(identifier):
        if os.name=="nt":
            command=["docker","--context","desktop-linux"]
        else:
            command=["/usr/bin/docker","--host=unix:///var/run/docker.sock"]
        proc=subprocess.run([*command,"image","inspect",identifier],capture_output=True,timeout=15)
        return json.loads(proc.stdout)[0] if proc.returncode==0 else None
    return loaded_image(manifest,role,inspect)
def main():
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest="action",required=True)
    c=sub.add_parser("create");c.add_argument("--repository",type=Path,required=True);c.add_argument("--commit",required=True);c.add_argument("--build-receipt",type=Path,required=True);c.add_argument("--output",type=Path,required=True)
    c.add_argument("--existing-docker-save",type=Path,help="Already-exported two-ID archive; the same full verifier runs before inclusion")
    v=sub.add_parser("verify");v.add_argument("--archive",type=Path,required=True);v.add_argument("--sha256",required=True);v.add_argument("--commit",required=True);v.add_argument("--repository",type=Path)
    v.add_argument("--check-loaded",action="store_true",help="Also read the local Docker daemon for the two exact imported images")
    a=p.parse_args()
    result=create(a.repository,a.commit,a.build_receipt,a.output,a.existing_docker_save) if a.action=="create" else verify(a.archive,a.sha256,a.commit,a.repository)
    if a.action=="verify" and a.check_loaded:
        with zipfile.ZipFile(a.archive) as z:
            manifest=json.loads(z.read("contents.json"))
        result.update(dockerLoaded=True,loadedImages={role:inspect_loaded_role(manifest,role) for role in ("node","python")})
    print(json.dumps(result,ensure_ascii=True))
if __name__=="__main__":main()

