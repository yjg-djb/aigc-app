"""Bind the shared release plan to the original job's verified public database and model policy."""
import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit
from successor_contract import AGENT, DB, JOB, LOGIN, WEB

def bindings(template):
    services=template["compose"]["services"]
    api=services["api"]["environment"]
    py=services["agent"]["environment"]
    if services["app-db"]["environment"]["POSTGRES_DB"]!=DB or services["identity-db"]["environment"]["POSTGRES_DB"]==DB:
        raise ValueError("Expected the original business database distinct from identity")
    policies=json.loads(api["AGENT_APP_POLICIES"])
    if set(policies)!={"creative","display"}:
        raise ValueError("Expected the two deployed agent profiles")
    creative,display=policies["creative"],policies["display"]
    if not all(re.fullmatch("[0-9a-f]{64}",p["scopeHash"]) for p in (creative,display)):
        raise ValueError("Unexpected application scope")
    origin=api["AGENT_APP_MEDIA_ORIGIN"];u=urlsplit(origin);prefix=api["AGENT_APP_MEDIA_PATH_PREFIX"]
    if u.scheme!="https" or u.username or u.password or u.query or u.fragment or u.path not in ("","/") or not u.hostname or not re.fullmatch("/[a-z0-9-]+(?:/[a-z0-9-]+)*",prefix):
        raise ValueError("Expected the existing HTTPS media route")
    return {"expected_db":DB,"web_role":WEB,"worker_role":LOGIN["deletion-worker"],"identity_role":LOGIN["native-auth"],
        "payment_role":LOGIN["accounting"],"management_role":LOGIN["management-book"],"runtime_role":WEB,
        "ai_worker_role":LOGIN["agent-scheduler"],"crowdfunding_role":LOGIN["crowdfunding-settler"],"python_role":AGENT,
        "commerce_role":LOGIN["commerce-maintenance"],"receipt_days":api.get("ORDER_AUTO_RECEIPT_DAYS","7"),
        "stale_hours":api.get("NOTIFICATION_OUTBOX_MAX_AGE_HOURS","72"),
        "allowance_id":py["DIRECT_ARK_ALLOWANCE_ID"],"creative_scope":creative["scopeHash"],"display_scope":display["scopeHash"],
        "media_url_prefix":origin.rstrip("/")+prefix+"/api/ai/agent-media/content?access_token=",
        "storage_identity":api["AGENT_APP_STORAGE_IDENTITY"],"retention_ms":api["AGENT_APP_ARTIFACT_RETENTION_MS"],
        "creative_price":creative["priceVersion"],"creative_ttl":str(creative["dispatchTtlSeconds"]),"creative_model":creative["model"],
        "creative_provider":creative["provider"],"creative_credits":str(creative["credits"]),"creative_undelivered":creative["undeliveredPolicy"],
        "display_price":display["priceVersion"],"display_credits":str(display["credits"]),
        "display_provider":display["provider"],"display_model":display["model"],
        "display_ttl":str(display["dispatchTtlSeconds"]),"display_undelivered":display["undeliveredPolicy"],
        "source_grant_ttl_ms":api["AGENT_APP_MEDIA_TTL_MS"]}

if __name__=="__main__":
    from derive_owner import read_public, sha, SITE, LAB
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--original",required=True,type=Path);p.add_argument("--local-neighbor",action="store_true")
    p.add_argument("--output",type=Path,required=True);a=p.parse_args()
    root=a.original.absolute()
    if root.is_symlink() or not root.is_dir():raise ValueError("Original owner directory required")
    pins=LAB if a.local_neighbor else SITE
    member="runtime/linux-runtime-template.json";manifest=read_public(root,"ai-deployment-manifest.json");raw=read_public(root,member)
    if sha(manifest)!=pins["manifest"] or sha(raw)!=pins["template"]:raise ValueError("Original manifest or service template changed")
    rec=json.loads(manifest)["files"][member]
    if rec!={"bytes":len(raw),"sha256":sha(raw)}:raise ValueError("Unbound original service template")
    plan=json.loads(raw)
    if plan["compose"]["services"]["api"]["container_name"]!="ido-mobile-candidate-v1-"+JOB+"-api":raise ValueError("Target API is not the original job")
    entry={"source":"local-neighbor" if a.local_neighbor else "verified-original","executionId":JOB,"originalManifest":sha(manifest),"originalTemplate":sha(raw),"bindings":bindings(plan)}
    with a.output.open("x",encoding="utf-8") as out:out.write(json.dumps(entry,indent=2)+"\n")
    print(json.dumps({"database":DB,"roles":len(LOGIN)+2,"source":entry["source"],"planInputCreated":True,"databaseConnections":0}))
