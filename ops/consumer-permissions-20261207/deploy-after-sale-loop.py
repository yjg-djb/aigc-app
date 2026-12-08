"""Apply or roll back the reviewed Shenzhen after-sale bundle. Run as root from its verified directory."""
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROJECT = "ido-independent-b5edd609"
BASE = Path("/srv") / PROJECT
SITE = BASE / "permissions/compose.site.json"
SIGNER = "ido-alipay-signer-20260910-v1"
UNIT = "ido-alipay-signer.service"
POLICY = "server/integrations/alipay-signing-policy.ts"
ORDER = "OD202612080000000023"
SAVED = ROOT / "prior-compose.json"
PLAN = ROOT / "activation.json"
ORIGINAL_COMPOSE = "ceba5f79c354250afafff05177830a5392e0e8a308af27702cf890ab1323e17c"
EXPECTED_SIGNER = "sha256:d38f7d52ca0fc1e8b160e65f758dbf3eab033f7ec3f58102ea214f52fee2a8ae"
SAFE = ["NetworkMode","ReadonlyRootfs","CapDrop","CapAdd","SecurityOpt","Tmpfs","RestartPolicy","PidsLimit","GroupAdd","Memory","NanoCpus",
        "Privileged","Devices","DeviceRequests","PidMode","IpcMode","UsernsMode","PortBindings","ReadonlyPaths","MaskedPaths","Sysctls","Ulimits","MemorySwap"]
FILES = json.loads((ROOT / "files.json").read_text())
PROJECT_SERVICES = ("api","management-book")
D = ["docker"]

def run(cmd, data=None):
    return subprocess.run(cmd, input=data, stdout=subprocess.PIPE, check=True).stdout

def sha(data):
    return hashlib.sha256(data).hexdigest()

def require(condition, message):
    if not condition:
        raise RuntimeError(message)

def inspect(name):
    return json.loads(run(D+["inspect",name]))[0]

def db(statement):
    return run(D+["exec","-i",PROJECT+"-app-db-1","sh","-c",
        'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],statement.encode()).decode().strip()

def compose():
    args=D+["compose","--project-name",PROJECT,"--project-directory",str(BASE)]
    for f in [BASE/"compose.json",BASE/"phone-read-c0a260eb/compose.api.json",BASE/"phone-ref-c7c2a9d4/compose.refs.json",SITE]:
        args+=["-f",str(f)]
    return args

def write_site(contents):
    temp=SITE.with_name("compose.after-sale.tmp")
    temp.write_bytes(contents)
    os.chmod(temp,SITE.stat().st_mode & 0o777)
    os.replace(temp,SITE)

def verified_trade():
    rows=db("""select replace(p.id::text,'-','') from public.payments p join public.orders o on o.id=p.order_id
      where o.order_no='OD202612080000000023' and o.currency='CNY' and o.total=0.10 and o.payment_status='paid'
      and p.currency=o.currency and p.provider='alipay' and p.status='succeeded' and p.amount=0.10 and p.amount_minor=10
      and split_part(p.provider_payment_id,':',3)=replace(p.id::text,'-','')
      and exists(select from public.payment_provider_events e where e.payment_id=p.id and e.order_id=o.id
        and e.outcome='succeeded' and e.provider=p.provider and e.provider_payment_id=p.provider_payment_id and e.amount_minor=10
        and e.currency='CNY' and (e.verification_method='provider_query' or (e.verification_method='webhook_signature' and e.signature_verified)))
      and not exists(select from public.payment_refunds r where r.payment_id=p.id);""")
    require(re.fullmatch("[0-9a-f]{32}",rows),"Original signed collection and unrefunded ten-fen balance must match.")
    return rows

def stage_signer(trade):
    original=inspect(SIGNER)
    hc=original["HostConfig"]; cfg=original["Config"]
    require(original["Image"]==EXPECTED_SIGNER and hc["NetworkMode"]=="none" and hc["ReadonlyRootfs"] and not hc["Privileged"],"Signer baseline changed.")
    actual=run(D+["exec",SIGNER,"cat","/app/"+POLICY])
    require(sha(actual)=="a5dd86e2e85717b67d7ff4b78f790357ae534189cc899801f1fd036c972ec1dd","Signer source changed.")
    # Apply only the reviewed hunks to the host's original signer, retaining any existing deployment-specific lines.
    src=actual.decode()
    for before,after in json.loads((ROOT/"signer-edits.json").read_text()):
        require(src.count(before)==1,"Unexpected signer patch context.")
        src=src.replace(before,after,1)
    signer_file=ROOT/"signing-policy.ts"
    signer_file.write_text(src)
    os.chmod(signer_file,0o444)
    mounts=hc["Mounts"]
    require({m["Target"] for m in mounts}=={"/config/policy.json","/material","/run/ido-payment-socket"},"Signer mount baseline changed.")
    file=next(m["Source"] for m in mounts if m["Target"]=="/config/policy.json")
    config=json.loads(Path(file).read_text())
    policy=config["policy"]
    require(policy["allowRefunds"] is False and "singleRefund" not in policy and policy["maxAmountMinor"]==200000,"Signer policy changed.")
    require(db("select count(*) from public.payments where id='"+trade+"'::uuid and split_part(provider_payment_id,':',1)='"+checked_numeric(policy["appId"])+"' and split_part(provider_payment_id,':',2)='"+checked_numeric(policy["sellerId"])+"';")=="1","Merchant binding mismatch.")
    policy["singleRefund"]={"outTradeNo":trade,"amountMinor":10}
    policy_path=ROOT/"single-payment-policy.json"
    policy_path.write_text(json.dumps(config,separators=(",",":")))
    os.chmod(policy_path,0o444)
    stage=SIGNER+"-after-sale-stage"
    args=D+["create","--name",stage,"--read-only","--network","none","--user",cfg["User"],"--cap-drop","ALL",
        "--cap-add","SETGID","--cap-add","SETUID","--security-opt","no-new-privileges","--pids-limit",str(hc["PidsLimit"]),
        "--memory",str(hc["Memory"]),"--memory-swap",str(hc["MemorySwap"]),"--cpus",str(hc["NanoCpus"]/1e9),"--tmpfs","/tmp:"+hc["Tmpfs"]["/tmp"]]
    for limit in hc.get("Ulimits") or []:
        args += ["--ulimit", f'{limit["Name"]}={limit["Soft"]}:{limit["Hard"]}']
    for key,value in (cfg.get("Labels") or {}).items():
        args += ["--label", key+"="+value]
    for m in mounts:
        require(m["Type"]=="bind","Unexpected signer volume type.")
        source=str(policy_path) if m["Target"]=="/config/policy.json" else m["Source"]
        args+=["--mount","type=bind,source="+source+",target="+m["Target"]+(",readonly" if m.get("ReadOnly") else "")]
    args+=["--mount","type=bind,source="+str(signer_file)+",target=/app/"+POLICY+",readonly"]
    for value in cfg["Env"]: args+=["--env",value]
    replacement=run(args+[original["Image"]]+cfg["Cmd"]).decode().strip()
    try:
        new=inspect(replacement)
        require(all(new["HostConfig"].get(k)==hc.get(k) for k in SAFE),"Signer isolation differs: "+",".join(k for k in SAFE if new["HostConfig"].get(k)!=hc.get(k)))
        require(all(new["Config"].get(k)==cfg.get(k) for k in ("User","Entrypoint","Cmd","WorkingDir","Labels")) and
            sorted(new["Config"]["Env"])==sorted(cfg["Env"]),"Signer startup configuration differs.")
    except BaseException:
        run(D+["rm",replacement]);raise
    return original["Id"],replacement

def checked_numeric(value):
    require(isinstance(value,str) and re.fullmatch("[0-9]{16,32}",value),"Unexpected merchant identifier.")
    return value

def healthy(name):
    state=inspect(name)["State"]
    return state["Running"] and state.get("Health",{}).get("Status","healthy")=="healthy"

def await_health():
    for _ in range(65):
        if all(healthy(PROJECT+"-"+n+"-1") for n in PROJECT_SERVICES) and healthy(SIGNER):
            return
        time.sleep(1)
    raise RuntimeError("Service readiness timed out.")

def reconnect_accounting():
    # systemd recreates RuntimeDirectory when the signer stops. A running container can retain the old directory mount.
    accounting = PROJECT+"-accounting-1"
    destination = "/run/ido-payment-socket"
    source = next(m["Source"] for m in inspect(accounting)["Mounts"] if m["Destination"]==destination)
    require(Path(source)==Path("/run/ido-alipay-signer/socket"),"Unexpected signer socket mount.")
    host_inode = str(Path(source).stat().st_ino)
    if run(D+["exec",accounting,"stat","-c","%i",destination]).decode().strip()!=host_inode:
        run(D+["restart","--timeout","30",accounting])
    probe = """
      import {accountingMode,paymentIpc} from './server/candidates/alipay-accounting-channel.ts';
      const binding=accountingMode(process.env,'external');
      const reply=await paymentIpc(binding,'/ready','GET',{});
      const data=JSON.parse(reply.body.toString());
      process.exitCode=Number(!(reply.status===200 && data.workerReady===true && data.release===binding.release
        && data.role===binding.role && data.database===binding.database));
    """
    deadline = time.monotonic()+65
    while time.monotonic()<deadline:
        result = subprocess.run(D+["exec",PROJECT+"-api-1","node","--input-type=module","-e",probe],
                                stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        if result.returncode==0:
            return
        time.sleep(1)
    raise RuntimeError("Accounting service failed its authenticated readiness check.")

def bounded_smoke(trade):
    # Never sign or send a live payment/refund. Validate the loaded matcher with unsigned fields.
    probe = """
      import fs from 'node:fs';
      import assert from 'node:assert/strict';
      import {captureSigningPolicy,validateAlipaySigningFields} from './server/integrations/alipay-signing-policy.ts';
      const p=captureSigningPolicy(JSON.parse(fs.readFileSync('/config/policy.json')).policy), at=Date.now();
      assert.equal(p.allowRefunds,false);assert.equal(p.singleRefund.outTradeNo,process.argv[1]);assert.equal(p.singleRefund.amountMinor,10);
      const fields=(trade,amount)=>({app_id:p.appId,method:'alipay.trade.refund',charset:'utf-8',sign_type:'RSA2',version:'1.0',
        timestamp:new Date(at+28800000).toISOString().slice(0,19).replace('T',' '),format:'JSON',
        biz_content:JSON.stringify({out_trade_no:trade,out_request_no:'b'.repeat(32),refund_amount:amount})});
      validateAlipaySigningFields(fields(process.argv[1],'0.10'),p,at);
      assert.throws(()=>validateAlipaySigningFields(fields(process.argv[1],'0.11'),p,at));
      assert.throws(()=>validateAlipaySigningFields(fields('f'.repeat(32),'0.10'),p,at));
    """
    run(D+["exec",SIGNER,"node","--input-type=module","-e",probe,trade])
    sql="""BEGIN READ ONLY;
      select o.user_id as buyer,f.id as fulfillment,o.id as ord from public.orders o join public.order_fulfillments f on f.order_id=o.id
      where o.order_no='OD202612080000000023' and f.subtotal=0.10 \\gset
      SET LOCAL ROLE ido_consumer_web;
      SELECT set_config('app.account_id',:'buyer',true) AS bound \\gset
      SELECT 'eligible='||(source_count=1 AND consistent AND active_request_id is null AND available_amount::numeric=0.10)::text
        FROM ido_after_sale.buyer_balance(:'fulfillment');
      SELECT 'buyer_cases='||count(*) FROM ido_after_sale.buyer_cases WHERE order_id=:'ord';
      ROLLBACK;"""
    require(db(sql).splitlines()==["eligible=true","buyer_cases=0"],"Buyer eligibility/previous requests changed.")

def activate():
    require(not PLAN.exists() and not SAVED.exists(),"Activation already staged. Inspect or roll back first.")
    before=SITE.read_bytes()
    require(sha(before)==ORIGINAL_COMPOSE,"Site configuration changed.")
    require(db("select to_regnamespace('ido_after_sale') is null")=="t","Refund schema already exists; inspect first.")
    service_config=json.loads(before)
    for name in PROJECT_SERVICES:
        container=PROJECT+"-"+name+"-1"
        volumes=service_config["services"][name].setdefault("volumes",[])
        for path,item in FILES.items():
            if not path.startswith("server/") or path==POLICY:continue
            check=D+["exec",container,"sh","-c",'if test -f "$1"; then cat "$1"; fi',"sh","/app/"+path]
            current=run(check).replace(b"\r\n",b"\n")
            require((sha(current) if current else None)==item["baseline"],"Source baseline mismatch: "+name+" "+path)
            volumes[:]=[v for v in volumes if v.get("target")!="/app/"+path]
            volumes.append({"type":"bind","source":str(ROOT/path),"target":"/app/"+path,"read_only":True,"bind":{"create_host_path":False}})
    trade=verified_trade()
    old,new=stage_signer(trade)
    SAVED.write_bytes(before);os.chmod(SAVED,0o600)
    PLAN.write_text(json.dumps({"old":old,"new":new}));os.chmod(PLAN,0o600)
    try:
        db((ROOT/"after-sale-loop.sql").read_text())
        write_site((json.dumps(service_config,indent=2)+"\n").encode())
        run(compose()+["config","--quiet"])
        run(compose()+["up","-d","--no-deps","--pull","never","--no-build","--force-recreate",*PROJECT_SERVICES])
        run(["systemctl","stop",UNIT])
        run(D+["rename",old,SIGNER+"-prior-after-sale"])
        run(D+["rename",new,SIGNER])
        run(["systemctl","start",UNIT])
        await_health()
        reconnect_accounting()
        require(run(D+["exec",SIGNER,"cat","/app/"+POLICY])==(ROOT/"signing-policy.ts").read_bytes(),"Signer source differs.")
        for name in PROJECT_SERVICES:
            for path,item in FILES.items():
                if path.startswith("server/") and path!=POLICY:
                    require(sha(run(D+["exec",PROJECT+"-"+name+"-1","cat","/app/"+path]))==item["sha256"],"Serving source mismatch.")
        bounded_smoke(trade)
        print("ACTIVE: restricted buyer and review paths; general refunds disabled; original ten-fen transaction permitted.",flush=True)
    except BaseException:
        rollback();raise

def rollback():
    state=json.loads(PLAN.read_text())
    old,new=state["old"],state["new"]
    if inspect(old)["Name"].lstrip("/")!=SIGNER:
        run(["systemctl","stop",UNIT])
        if inspect(new)["Name"].lstrip("/")==SIGNER:run(D+["rename",new,SIGNER+"-after-sale-stage"])
        run(D+["rename",old,SIGNER])
    run(["systemctl","start",UNIT])
    if SITE.read_bytes()!=SAVED.read_bytes():
        write_site(SAVED.read_bytes())
        run(compose()+["up","-d","--no-deps","--pull","never","--no-build","--force-recreate",*PROJECT_SERVICES])
    if db("select to_regnamespace('ido_after_sale') is not null")=="t":
        db("""BEGIN; SET LOCAL lock_timeout='5s';
        DROP FUNCTION ido_after_sale.review_case(uuid,text,text,jsonb,numeric,uuid,text,boolean);
        DROP FUNCTION ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text);
        DROP FUNCTION ido_after_sale.buyer_balance(uuid);
        DROP VIEW ido_after_sale.buyer_cases; DROP SCHEMA ido_after_sale; COMMIT;""")
    reconnect_accounting()
    print("Previous services restored; business rows retained.",flush=True)

if __name__=="__main__":
    require(os.geteuid()==0 and ROOT.parent==BASE and ROOT.name.startswith("after-sale-loop-"),"Unexpected installation directory.")
    for name,entry in FILES.items():require(sha((ROOT/name).read_bytes())==entry["sha256"],"Bundle file mismatch: "+name)
    if sys.argv[1:]==["apply"]:activate()
    elif sys.argv[1:]==["rollback"]:rollback()
    else:raise SystemExit("Expected apply or rollback")
