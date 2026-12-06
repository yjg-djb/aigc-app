"""Produce a public, stationary candidate tree from the job's pinned input; never switch/start services."""
import argparse
import ast
import copy
import hashlib
import json
import os
import re
import stat
import uuid
from pathlib import Path, PurePosixPath
from derive_role_frames import derive, derive_web_sender, replace_once
from successor_contract import JOB, START, STOP, derive_template

SITE={"manifest":"99b1d308b102c4f1a5b4e34b93308a9f9377c164ed5387ae5aacf4b54b168edd",
      "template":"d369db13cdade7cc024e15688a29484c455e871d3e774004e6129a2815bf8d22",
      "start":"2b6b2f03d47e09e477ba343e233cc3be787fbd2b4e1a0bbc2f7e0af580626c71",
      "runtime":"3db8e0b3b3090acad0f3d0e28d076c9bd231e602c9614cf7daba55a6447ba62a"}
LAB={"manifest":"04396a88229933e443eabada8497fd5f08a92062f0ab319e1592fe2ec3f7e480",
     "template":"eca3e6df8d0e210beac5eb95bf56fa1f48d63da3c101ec419535c5b3dbbbe4cc",
     "start":"0546a1bd7f8cd865a1263bc3bcaad675e76c94d012803880c16168d40ca8ce82",
     "runtime":"400b489682e044313489faf7426fbd4df05b767cdbf74b54fe269f986d535caf"}
STATIC={"linux-supervisor.py":"9428857cc36e03b62ae4141791170ad113275db51378f9453115c024b7af6e23",
        "linux-recovery.py":"ce05a56b71b14c1e2ff19361012748c12b69c9785a2f99687a6feccc8bcdabda",
        "linux-docker.py":"00e6db307c67ce9b32d67aee00650bd945d915ef26b0af4f1bc0260847483599",
        "linux-runner.py":"c18f5573fdc652eb1ffb37a02167c0207e43354513e7ab218701b9e6b69015fb"}
def sha(raw): return hashlib.sha256(raw).hexdigest()
def pin(raw): return dict(bytes=len(raw),sha256=sha(raw))
def canonical(obj): return json.dumps(obj,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode()
def verify(value,code):
    if not value: raise ValueError(code)

def unit_selection(directory,authority):
    verify(re.fullmatch(r"/srv/ido-mobile-candidate-v1/(?:launch-readiness-staged-20261114-v1|consumer-[0-9a-f]{16}-[0-9a-f]{16})",directory),"CANDIDATE_UNIT_DIRECTORY")
    runner="/usr/bin/python3 -I -B "+directory+"/runtime/linux-runner.py"
    run=runner+" --run "+JOB+" "+authority
    recover=runner+" --recover "+JOB+" "+authority
    return {"ido-mobile-candidate-v1.service":{"ExecStart":[run],"ExecStopPost":[recover]},
            "ido-mobile-candidate-v1-recovery.service":{"ExecStart":[recover]}}

def bind_deployment_contract(files,original,template,upgraded,release,old_root):
    api=template["compose"]["services"]["api"]
    env=api["environment"];path=env["DESIGNER_DEPLOYMENT_CONTRACT_PATH"]
    mounts=[m for m in api["volumes"] if m["target"]==path]
    verify(len(mounts)==1 and mounts[0]["read_only"] is True and mounts[0]["type"]=="bind","SOURCE_DESIGNER_CONTRACT_MOUNT")
    rel="release/"+JOB+"/designer-deployment-contract.json"
    verify(mounts[0]["source"]==old_root+"/"+rel,"SOURCE_DESIGNER_CONTRACT_LOCATION")
    raw=original[rel];parent_digest=sha(raw)
    verify(parent_digest==env["DESIGNER_DEPLOYMENT_CONTRACT_SHA256"],"SOURCE_DESIGNER_CONTRACT_DIGEST")
    contract=json.loads(raw)
    expect={"format":"ido-designer-edge-contract-v1","sourceCommit":env["APP_RELEASE_SHA"],
            "submissionScope":env["CANDIDATE_PRIVATE_OPERATIONS_SCOPE"],"schema":"0149_ai_experience_admission",
            "api":{"host":"0.0.0.0","port":8787,"publishedPorts":[]},"edge":{"host":"127.0.0.1","port":18443,"admission":"required"}}
    encode=lambda value:json.dumps(value,ensure_ascii=False,separators=(",",":")).encode("utf-8")
    verify(raw==encode(expect) and contract==expect,"SOURCE_DESIGNER_CONTRACT_BINDING")
    expect["sourceCommit"]=release;new=encode(expect)
    for name,v in original.items():
        if v==raw:files[name]=new
        elif parent_digest.encode() in v and name!="runtime/linux-runtime-template.json":
            verify(name.startswith("operations/") and name.endswith("-environment.json"),"UNCLASSIFIED_DESIGNER_CONTRACT_CONSUMER")
            values=json.loads(v);verify(values.get("DESIGNER_DEPLOYMENT_CONTRACT_SHA256")==parent_digest and values.get("APP_RELEASE_SHA")==env["APP_RELEASE_SHA"],"SOURCE_DESIGNER_ENVIRONMENT")
            values.update(APP_RELEASE_SHA=release,DESIGNER_DEPLOYMENT_CONTRACT_SHA256=sha(new));files[name]=canonical(values)
    upgraded["compose"]["services"]["api"]["environment"]["DESIGNER_DEPLOYMENT_CONTRACT_SHA256"]=sha(new)

def read_public(root,name):
    parts=PurePosixPath(name)
    verify(not parts.is_absolute() and str(parts)==name and not set(parts.parts)&{"..","."} and "\\" not in name,"SOURCE_MEMBER_PATH")
    target=root
    for part in parts.parts:
        target=target/part
        verify(not target.is_symlink(),"SOURCE_MEMBER_LINK")
    info=target.stat()
    verify(stat.S_ISREG(info.st_mode) and 0<info.st_size<=8*1024*1024,"SOURCE_MEMBER_SIZE")
    return target.read_bytes()

def patch_mount_guard(raw):
    src=raw.decode()
    for marker,role in [("START_ALIPAY_SERVICE_INVALID","accounting"),("START_JOURNAL_SERVICE_INVALID","deletion-worker")]:
        tree=ast.parse(src)
        calls=[n for n in ast.walk(tree) if isinstance(n,ast.Call) and len(n.args)==2 and isinstance(n.args[1],ast.Constant) and n.args[1].value==marker]
        verify(len(calls)==1,"SOURCE_ROLE_CHECK_CHANGED")
        prior=ast.get_source_segment(src,calls[0]); upgraded=replace_once(prior,'== "api"','== "'+role+'"')
        src=replace_once(src,prior,upgraded)
    src=replace_once(src,'(("api", "/run/mobile-native-auth/api.json")','(("native-auth", "/run/mobile-native-auth/api.json")')
    src=replace_once(src,'        if mount["type"] != "bind":','''        if mount["type"] == "bind":
            module_spec=importlib.util.spec_from_file_location("successor_contract",Path(__file__).with_name("successor_contract.py"))
            module=importlib.util.module_from_spec(module_spec)
            module_spec.loader.exec_module(module)
            if module.verify_new_mount(service,mount,container.get("Mounts",[])): continue
        if mount["type"] != "bind":''')
    src=replace_once(src,'    if role in ("api", "agent"):', '''    if role in ROLE_NAMES:
        spec=importlib.util.spec_from_file_location("successor_frame",Path(__file__).with_name("linux-ai-credentials.py"))
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        module.validate_service_frame(frame,role,execution_id)
        return
    if role in ("api", "agent"):'''.replace('ROLE_NAMES',repr(START)))
    return src.encode()

def additional_credentials(raw,release):
    s=raw.decode()
    template='''SERVICE_ROLES=ROLE_NAMES
SERVICE_AI_KEYS={"accessKeyId":"ALIYUN_ACCESS_KEY_ID","secretAccessKey":"ALIYUN_SECRET_ACCESS_KEY","arkApiKey":"ARK_API_KEY","serviceToken":"AGENT_SERVICE_TOKEN"}

def service_frame(role,identifier,values=None):
    require(identifier==ID and role in SERVICE_ROLES)
    fields={"executionId":ID,"format":"ido-0149-role-start-v1","release":"RELEASE","role":role}
    if role=='agent-scheduler':fields.update({k:values[n].decode('ascii') for k,n in SERVICE_AI_KEYS.items()})
    return bytearray(json.dumps(fields,sort_keys=True,separators=(",",":")).encode()+b"\\n")

def validate_service_frame(frame,role,identifier):
    if role!='agent-scheduler':require(frame==service_frame(role,identifier));return
    require(len(frame)<=4096)
    doc=json.loads(frame,object_pairs_hook=unique)
    values={n:bytearray(doc[k],'ascii') for k,n in SERVICE_AI_KEYS.items()}
    try:
        require(all(re.fullmatch(pattern,doc[name]) for name,pattern in [('accessKeyId',r'LTAI[A-Za-z0-9]{4,124}'),('secretAccessKey',r'[A-Za-z0-9]{16,256}'),('arkApiKey',r'[A-Za-z0-9_-]{16,256}'),('serviceToken',r'[a-f0-9]{64}')]))
        require(len(set(doc[k] for k in SERVICE_AI_KEYS))==len(SERVICE_AI_KEYS) and frame==service_frame(role,identifier,values))
    finally:
        for v in values.values():v[:]=b'\\0'*len(v)


class AiCredentials:'''
    s=replace_once(s,"class AiCredentials:",template.replace("RELEASE",release).replace("ROLE_NAMES",repr(START)))
    s=replace_once(s,'        if role not in ("api", "agent"):','        if role in SERVICE_ROLES: return service_frame(role,ID,self.values)\n        if role not in ("api", "agent"):')
    return s.encode()

def prepare(root,image,release,lab=False,authority=None,python_image=None):
    pins=LAB if lab else SITE
    manifest_bytes=read_public(root,"ai-deployment-manifest.json")
    verify(sha(manifest_bytes)==pins["manifest"],"SOURCE_MANIFEST_PIN")
    m=json.loads(manifest_bytes)
    verify(m.get("executionId")==JOB and 0<len(m["files"])<=300,"SOURCE_JOB_MISMATCH")
    orig={}
    for name,entry in m["files"].items():
        raw=read_public(root,name);verify(pin(raw)==entry,"SOURCE_MANIFEST_MEMBER_CHANGED");orig[name]=raw
    for name,digest in {**STATIC,"linux-runtime-template.json":pins["template"],"linux-start.py":pins["start"],"linux-runtime.py":pins["runtime"]}.items():
        verify(sha(orig["runtime/"+name])==digest,"SOURCE_RUNTIME_CHANGED")
    files=dict(orig);prefix="release/"+JOB+"/"
    old_root=m["destination"]
    verify(old_root=="/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1","SOURCE_RUNTIME_DIRECTORY")
    old_plan=json.loads(orig["runtime/staged-plan.json"])
    if authority is None and lab:authority=old_plan["authoritySha256"]
    verify(isinstance(authority,str) and re.fullmatch(r"[0-9a-f]{64}",authority),"EXISTING_UNIT_AUTHORITY_REQUIRED")
    verify(re.fullmatch(r"sha256:[0-9a-f]{64}",image) and re.fullmatch(r"[0-9a-f]{40}",release),"CANDIDATE_VERSION_BINDING")
    new_root="/srv/ido-mobile-candidate-v1/consumer-"+release[:16]+"-"+image[7:23]
    template=json.loads(orig["runtime/linux-runtime-template.json"])
    verify(isinstance(python_image,str) and re.fullmatch("sha256:[0-9a-f]{64}",python_image),"ISOLATED_PYTHON_IMAGE_REQUIRED")
    upgraded=derive_template(template,image,release,python_image)
    bind_deployment_contract(files,orig,template,upgraded,release,old_root)
    for name in ("api-start.mjs","agent-start.py","linux-ai-credentials.py"):
        new=derive(name,orig[prefix+name])
        if name=="linux-ai-credentials.py":
            verify(orig["runtime/"+name]==orig[prefix+name],"SOURCE_FRAME_COPIES_DISAGREE")
            new=additional_credentials(new,release)
            files["runtime/"+name]=new
        files[prefix+name]=new
    files["runtime/successor_contract.py"]=Path(__file__).with_name("successor_contract.py").read_bytes()
    files["runtime/linux-start.py"]=patch_mount_guard(orig["runtime/linux-start.py"])
    old_order='("edge", "api", "agent", "identity", "app-db", "identity-db")'
    for name in ("linux-supervisor.py","linux-recovery.py","linux-state.py"):
        key="runtime/"+name
        s=replace_once(orig[key].decode(),old_order,repr(STOP))
        if name=="linux-supervisor.py":
            s=replace_once(s,'            self._start_role("api")',
                '            for role in '+repr(START)+':\n                self._start_role(role)\n                self._wait(role, lambda v: v["State"].get("Health",{}).get("Status")=="healthy", 90)\n            self._start_role("api")')
            s=replace_once(s,'        for role in STOP_ORDER:\n            self._inspect_role(role)',
                '        for role in STOP_ORDER:\n            value=self._inspect_role(role)\n            if role in '+repr(START)+': require(value["State"].get("Health",{}).get("Status")=="healthy","SUPERVISOR_SERVICE_UNHEALTHY")')
        files[key]=s.encode()
    for entry in upgraded["launchers"]:
        name=entry["name"]
        if prefix+name in files and files[prefix+name]!=orig[prefix+name]:
            verify(pin(orig[prefix+name])=={"bytes":entry["bytes"],"sha256":entry["sha256"]},"SOURCE_LAUNCHER_PIN")
            entry.update(pin(files[prefix+name]))
    upgraded["credentials"].update({"webDb":"web-db","agentDb":"agent-db"})
    key="runtime/linux-runtime-template.json"
    files[key]=canonical(upgraded).replace((old_root+"/").encode(),(new_root+"/").encode());tpl=sha(files[key])
    verify(len(files[key])<65536,"TARGET_TEMPLATE_LIMIT")
    key="runtime/linux-runtime.py"
    code=replace_once(orig[key].decode(),pins["template"],tpl)
    code=replace_once(code,"TEMPLATE_LIMIT = 32768","TEMPLATE_LIMIT = 65536")
    code=replace_once(code,"PLAN_LIMIT = 65536","PLAN_LIMIT = 98304")
    files[key]=code.encode()
    # The original stopped-state handoff authenticates two distinct immutable
    # roots. Bind the successor's own management code to its sibling directory.
    named={"runtime/linux-admission.py","runtime/linux-service.py","runtime/linux-start.py","runtime/staged-runner.py"}
    seen={k for k,v in orig.items() if old_root.encode() in v}
    verify(seen==named|{"runtime/staged-plan.json","runtime/linux-runtime-template.json"},"SOURCE_RUNTIME_PATH_SET_CHANGED")
    for name in named:
        verify(old_root.encode() in files[name],"SOURCE_RUNTIME_PATH_MISSING")
        files[name]=files[name].replace(old_root.encode(),new_root.encode())
    path="runtime/staged-runner.py";code=files[path].decode()
    roots=[n.value for n in ast.parse(code).body if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id=="SOURCE"]
    verify(len(roots)==1 and ast.literal_eval(roots[0])==old_plan["sourceCommit"],"SOURCE_RUNNER_COMMIT_BINDING")
    files[path]=replace_once(code,ast.get_source_segment(code,roots[0]),repr(release)).encode()
    path="runtime/linux-release.py";code=files[path].decode();tree=ast.parse(code)
    roots=[n.value for n in tree.body if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id=="ROOT_PARTS"]
    verify(len(roots)==1 and ast.literal_eval(roots[0])==tuple(old_root.strip("/").split("/"))+("release",),"SOURCE_RELEASE_VERIFIER_PATH")
    files[path]=replace_once(code,ast.get_source_segment(code,roots[0]),repr(tuple(new_root.strip("/").split("/"))+("release",))).encode()
    plan=copy.deepcopy(old_plan)
    verify(plan["format"]=="ido-launch0149-staged-plan-v1" and plan["executionId"]==JOB,"SOURCE_STAGED_PLAN")
    operation=str(uuid.uuid5(uuid.NAMESPACE_URL,"ido:stopped-handoff:"+JOB+":"+pins["manifest"]+":"+tpl+":"+authority))
    plan.update(operationId=operation,authoritySha256=authority,runtimeDirectory=new_root,runtimeTemplateSha256=tpl,sourceCommit=release,
                baselineManifestSha256=pins["manifest"],baselineTemplateSha256=pins["template"],parentManifestSha256=pins["manifest"])
    files["runtime/staged-plan.json"]=canonical(plan)
    verify(not any(old_root.encode() in v for v in files.values()),"TARGET_STILL_POINTS_TO_PREVIOUS_DIRECTORY")
    m=copy.deepcopy(m)
    m.update(destination=new_root,parentManifestSha256=pins["manifest"],newTemplateSha256=tpl,
             successorApplicationSource=release,successorApplicationImage=image,
             successorIncludesFullDeploymentRehearsal=False)
    m["files"]={n:pin(v) for n,v in files.items()}
    files["ai-deployment-manifest.json"]=canonical(m)
    for n,v in files.items():
        if n.endswith(".py") and orig.get(n)!=v: compile(v,n,"exec")
    return files, {"sourceClass":"local-neighbor" if lab else "pinned-original-site","sourceManifestSha256":pins["manifest"],
                   "candidateManifestSha256":sha(files["ai-deployment-manifest.json"]),"configuredRoleCount":len(upgraded["compose"]["services"]),
                   "unchangedOriginals":sum(orig.get(n)==v for n,v in files.items()),
                   "runtimeDirectory":new_root,"priorRuntimeDirectory":old_root,"stoppedHandoffOperation":operation,"authoritySha256":authority,
                   "existingSystemdCommandsToVerify":unit_selection(old_root,authority),"candidateSystemdCommands":unit_selection(new_root,authority),
                   "frozenSource":release,"candidateApplicationImage":image,"touchedRuntime":False,"readyForLiveSwitch":False,
                   "changedPublicMembers":[n for n,v in files.items() if orig.get(n)!=v],
                   "pythonAgentProgramChanged":True,"pythonImage":python_image,
                   "requiresExternalProvisioning":["separate role logins and channel owners","fixed application image and compatible fallback","original admission state and pinned launch inputs"]}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("source","image","release","output"):p.add_argument("--"+name,required=True)
    p.add_argument("--python-image",required=True)
    p.add_argument("--local-neighbor",action="store_true")
    p.add_argument("--authority-sha256",help="Public authority digest from the effective existing job unit and journal.")
    a=p.parse_args();root=Path(a.source).resolve(strict=True);out=Path(a.output).absolute()
    verify(not out.exists() and not out.is_relative_to(root),"CANDIDATE_DIRECTORY_MUST_BE_FRESH")
    files,report=prepare(root,a.image,a.release,a.local_neighbor,a.authority_sha256,a.python_image)
    record=admission(root,files,a.local_neighbor)
    report["originalAdmissionOpen"]=record is not None
    report["candidateAdmissionInitiallyClosed"]=True
    out.mkdir(mode=0o700)
    for n,raw in files.items():
        if n=="ai-deployment-manifest.json":continue
        dest=out/n;dest.parent.mkdir(mode=0o755,parents=True,exist_ok=True)
        with dest.open("xb") as f:f.write(raw)
        if os.name=="posix":dest.chmod(0o444)
        verify(sha(dest.read_bytes())==sha(raw),"CANDIDATE_WRITE_CORRUPTION")
    (out/"admission").mkdir(mode=0o755)
    verify(record==admission(root,files,a.local_neighbor),"SOURCE_ADMISSION_CHANGED_DURING_PREPARATION")
    # The authenticated manifest is the last file: rejected partial trees have
    # no candidate entry. Only complete public inputs become traversable.
    dest=out/"ai-deployment-manifest.json"
    with dest.open("xb") as f:f.write(files[dest.name])
    if os.name=="posix":
        dest.chmod(0o444)
        for folder,dirs,names in os.walk(out,topdown=False):Path(folder).chmod(0o755)
    print(json.dumps(report,ensure_ascii=False))


def admission(root,files,local):
    directory=root/"admission"
    if local and not directory.exists():return None
    verify(directory.is_dir() and not directory.is_symlink(),"SOURCE_ADMISSION_DIRECTORY")
    entries=list(directory.iterdir())
    if not entries:return None
    verify(len(entries)==1 and entries[0].name=="open.json" and not entries[0].is_symlink(),"SOURCE_ADMISSION_MEMBERS")
    f=entries[0];meta=f.lstat()
    verify(stat.S_ISREG(meta.st_mode) and meta.st_nlink==1 and (local or (meta.st_uid==0 and stat.S_IMODE(meta.st_mode)==0o444)),"SOURCE_ADMISSION_MODE")
    assignments=[n for n in ast.parse(files["runtime/linux-admission.py"]).body if isinstance(n,ast.Assign)
                 and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id=="RECORD"]
    verify(len(assignments)==1,"SOURCE_ADMISSION_RECORD_CONTRACT")
    record=ast.literal_eval(assignments[0].value)
    verify(isinstance(record,bytes) and len(record)==meta.st_size<=4096 and f.read_bytes()==record,"SOURCE_ADMISSION_CONTENT")
    return record


if __name__=="__main__": main()

