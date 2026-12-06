"""Create public rollback-selection metadata while keeping all original code and image pins intact."""
import hashlib
import json
import uuid

def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(",",":"),allow_nan=False).encode("ascii")

def digest(data):return hashlib.sha256(data).hexdigest()

def plan(original,current,job,authority,destination):
    original.recheck();current.recheck()
    assert type(original) is type(current) and type(original).__name__=="RuntimeInputs"
    assert original.pins["template"]!=current.pins["template"] and destination not in (str(original.root),str(current.root))
    original.modules["linux-state"].RUNTIME.identifier(job)
    original.modules["linux-state"].RUNTIME.digest(authority)
    files=dict(original.files);key="runtime/staged-plan.json";manifest="ai-deployment-manifest.json"
    prior=json.loads(files[manifest]);staged=json.loads(files[key]);assert staged["executionId"]==job and staged["format"]=="ido-launch0149-staged-plan-v1"
    operation=str(uuid.uuid5(uuid.NAMESPACE_URL,"ido:rollback:"+job+":"+current.pins["manifest"]+":"+original.pins["manifest"]+":"+authority))
    staged.update(operationId=operation,authoritySha256=authority,runtimeDirectory=destination,runtimeTemplateSha256=original.pins["template"],
                  baselineManifestSha256=current.pins["manifest"],baselineTemplateSha256=current.pins["template"])
    if "parentManifestSha256" in staged:staged["parentManifestSha256"]=current.pins["manifest"]
    files[key]=canonical(staged)
    prior.update(destination=destination,newTemplateSha256=original.pins["template"])
    prior["files"][key]={"bytes":len(files[key]),"sha256":digest(files[key])}
    files[manifest]=canonical(prior)
    assert {n for n in files if files[n]!=original.files[n]}=={manifest,key}
    return files
