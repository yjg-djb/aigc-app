"""Run the approved release database plan inside the original owner's DB-only maintenance phase."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import selectors
import stat
import subprocess
import uuid

from derive_owner import SITE, read_public
from prepare_role_credentials import DESTINATION, LOGINS, protected, systemd, unpack
from public_database_binding import bindings
from register_database_logins import original_container
from package_offline_candidate import inspect_loaded_role
from successor_contract import DB, JOB

SCOPE = "ops/consumer-web-runtime-20261206/"
ORIGINAL = Path("/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1")
DOCKER = ["/usr/bin/docker", "--host=unix:///var/run/docker.sock"]
HASH = re.compile("[a-f0-9]{64}")
PROBE = b"select current_database() || '|' || session_user;"
NODE_PLAN = """import{readFileSync}from'node:fs';import{createHash}from'node:crypto';const i=JSON.parse(readFileSync(0));
const path='/app/scripts/consumer-release-database-plan.mjs';if(createHash('sha256').update(readFileSync(path)).digest('hex')!==i.sha)throw Error('PLAN_BYTES');
const{consumerDatabasePlan}=await import(path);console.log(JSON.stringify(consumerDatabasePlan(i.mode,i.bindings.expected_db,i.bindings)));"""
NODE_STEP = """import{readFileSync}from'node:fs';import{createHash}from'node:crypto';import{spawnSync}from'node:child_process';
const d=JSON.parse(readFileSync(0)),path='/app/scripts/'+d.file;if(createHash('sha256').update(readFileSync(path)).digest('hex')!==d.sha)throw Error('CLI_BYTES');
const r=spawnSync(process.execPath,[path,...d.args],{env:{...process.env,DATABASE_URL:d.url},stdio:['ignore','inherit','inherit']});
if(r.error)throw r.error;process.exitCode=r.status??1;"""
NODE_FENCE = """import{readFileSync}from'node:fs';import{Client}from'pg';
const d=JSON.parse(readFileSync(0)),db=new Client({connectionString:d.url,connectionTimeoutMillis:5000});let refused=false;
try{await db.connect()}catch(err){if(err?.code==='28000')refused=true;else throw Error('LOGIN_REFUSAL_NOT_CONFIRMED')}
finally{await db.end().catch(()=>{})}if(!refused)throw Error('LOGIN_STILL_OPEN');console.log('LOGIN_DISABLED_28000');"""
ROLE_PASSWORD_SQL = 'IFS= read -r PGPASSWORD || exit 1; export PGPASSWORD; exec psql -X --no-password -qAt -h 127.0.0.1 -v ON_ERROR_STOP=1 "$@"'
def need(ok, message):
    if not ok:raise ValueError(message)
def digest(data):return hashlib.sha256(data).hexdigest()
def encode(value):return (json.dumps(value,sort_keys=True,separators=(",",":"),ensure_ascii=True)+"\n").encode()
def directory(path):
    p=Path(path)
    need(p.is_absolute() and ".." not in p.parts,"ABSOLUTE_ROOT_OWNED_DIRECTORY_REQUIRED")
    for member in (p,*p.parents):
        st=member.lstat()
        need(stat.S_ISDIR(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,"UNSAFE_DIRECTORY")
    return p
def public_file(root,path,limit=4_000_000):
    need(re.fullmatch("[^\\\\]+",path) and all(i not in {".","..",""} for i in path.split("/")),"UNEXPECTED_FILE_PATH")
    loc=root/path
    directory(loc.parent)
    fd=os.open(loc,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,"rb") as handle:
        v=os.fstat(fd)
        need(stat.S_ISREG(v.st_mode) and v.st_uid==0 and not v.st_mode&0o022 and v.st_nlink==1 and 0<v.st_size<=limit,"UNSAFE_FILE")
        raw=handle.read(limit+1)
        need(len(raw)==v.st_size and os.path.samestat(v,loc.lstat()),"UNSTABLE_FILE")
        return raw
def journal_write(folder,record):
    file=folder/(".db-plan-"+secrets.token_hex(12));data=encode(record)
    with open(file,"xb") as out:
        os.fchmod(out.fileno(),0o600);out.write(data);out.flush();os.fsync(out.fileno())
    try:
        os.replace(file,folder/"database-plan.json")
        fd=os.open(folder,os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
    finally:file.unlink(missing_ok=True)
def checked_command(args,payload,timeout=180):
    # stderr can contain SQL details and must never enter a public receipt.
    proc=subprocess.run(args,input=payload,capture_output=True,timeout=timeout,env={"PATH":"/usr/sbin:/usr/bin:/sbin:/bin","LC_ALL":"C"})
    if proc.returncode:raise ValueError("FIXED_DATABASE_COMMAND_REFUSED")
    need(len(proc.stdout)<=4_000_000,"UNEXPECTED_COMMAND_OUTPUT")
    return proc.stdout
def limited_node(image,network,code,frame,command=checked_command):
    return command([*DOCKER,"run","--rm","--pull=never","-i","--network",network,"--user","1000:1000","--read-only",
        "--cap-drop","ALL","--security-opt","no-new-privileges","--pids-limit","96","--memory","384m","--log-driver","none",
        "--entrypoint","node",image,"--input-type=module","-e",code],encode(frame))
def role_secret(role):
    names=[name for name,login in LOGINS.items() if login==role]
    need(len(names)==1,"UNBOUND_DATABASE_ROLE")
    name=names[0];protected(DESTINATION,True)
    path=DESTINATION/(name+".cred");protected(path,False)
    return bytearray(unpack(name,systemd("decrypt",name,path.read_bytes())))
def secret_for(login,admin,ordinary):
    secret=admin() if login=="admin" else ordinary(login)
    need(type(secret) is bytearray and re.fullmatch(rb"[a-f0-9]{64}(?:\n)?",secret),"INVALID_EPHEMERAL_DATABASE_CREDENTIAL")
    if secret.endswith(b"\n"):del secret[-1:]
    return secret
def psql(db,login,body,values,ordinary,command=checked_command):
    need(login=="admin" or login in LOGINS.values(),"UNBOUND_DATABASE_ROLE")
    if login=="admin":
        args=[*DOCKER,"exec","-i","--user","postgres",db,"psql","-X","--no-password","-qAt","-h","/var/run/postgresql","-v","ON_ERROR_STOP=1","-U","postgres","-d",DB]
        payload=body
    else:
        args=[*DOCKER,"exec","-i","--user","postgres",db,"/bin/sh","-c",ROLE_PASSWORD_SQL,"psql","-U",login,"-d",DB]
        secret=secret_for(login,None,ordinary)
        try:payload=bytes(secret)+b"\n"+body
        finally:secret[:]=b"\0"*len(secret)
    for key,value in values.items():
        need(re.fullmatch("[a-z][a-z0-9_]{0,64}",key) and isinstance(value,(int,str)) and len(str(value))<=2048 and
             not re.search(r"[\x00-\x1f\x7f]",str(value)),"INVALID_PUBLIC_SQL_VARIABLE")
        args+=["-v",key+"="+str(value)]
    return command(args,payload)
def admin_sql_recipe(db,values):
    args=[*DOCKER,"exec","-i","--user","postgres",db,"psql","-X","--no-password","-qAt","-h","/var/run/postgresql","-v","ON_ERROR_STOP=1","-U","postgres","-d",DB]
    for key,value in values.items():
        need(re.fullmatch("[a-z][a-z0-9_]{0,64}",key) and isinstance(value,(int,str)) and len(str(value))<=2048 and
             not re.search(r"[\x00-\x1f\x7f]",str(value)),"INVALID_PUBLIC_SQL_VARIABLE")
        args+=["-v",key+"="+str(value)]
    return args
def transactional_sql(db,source,values,retain,guard,open_process=None):
    # One explicit transaction per reviewed administrator SQL file, without another
    # database table. Persist its real cluster ID and full PostgreSQL transaction ID
    # before issuing the mutating body; a crash can be reconciled from pg_xact_status.
    begin=list(re.finditer(rb"(?im)^[ \t]*BEGIN[ \t]*;[ \t]*\r?$",source))
    end=list(re.finditer(rb"(?im)^[ \t]*COMMIT[ \t]*;[ \t]*\r?$",source))
    need(len(begin)==len(end)==1 and not source[end[0].end():].strip() and begin[0].end()<end[0].start(),"SQL_TRANSACTION_SHAPE_CHANGED")
    args=admin_sql_recipe(db,values)
    factory=open_process or (lambda argv:subprocess.Popen(argv,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
        env={"PATH":"/usr/sbin:/usr/bin:/sbin:/bin","LC_ALL":"C"}))
    with factory(args) as proc:
        try:
            proc.stdin.write(source[:begin[0].end()]+b"\nSELECT 'FIXED_XID|' || system_identifier::text || '|' || pg_current_xact_id()::text FROM pg_control_system();\n")
            proc.stdin.flush()
            with selectors.DefaultSelector() as sel:
                sel.register(proc.stdout,selectors.EVENT_READ)
                need(bool(sel.select(15)),"DATABASE_TRANSACTION_ID_TIMEOUT")
                line=proc.stdout.readline(256)
            match=re.fullmatch(rb"FIXED_XID\|([0-9]{1,20})\|([0-9]{1,20})\r?\n",line)
            need(match is not None,"DATABASE_TRANSACTION_ID_UNAVAILABLE")
            retain({"systemIdentifier":match[1].decode(),"xid":match[2].decode()})
            guard()
            out,_=proc.communicate(input=source[begin[0].end():],timeout=180)
            need(proc.returncode==0 and len(out)<4_000_000,"FIXED_DATABASE_COMMAND_REFUSED")
            return out
        finally:
            if proc.poll() is None:
                proc.kill();proc.wait(timeout=10)
def transaction_status(db,identity,command=checked_command):
    need(set(identity)=={"systemIdentifier","xid"} and all(re.fullmatch("[0-9]{1,20}",x) for x in identity.values()),"WRONG_TRANSACTION_RECORD")
    query=("select coalesce(pg_xact_status('"+identity["xid"]+"'::xid8),'unavailable') from pg_control_system() where system_identifier::text='"+identity["systemIdentifier"]+"';")
    out=psql(db,"admin",query.encode(),{},None,command).strip().decode()
    need(out in {"committed","aborted","in progress","unavailable"},"DATABASE_TRANSACTION_STATUS_UNCONFIRMED")
    return out
def file_for(step):
    return ("scripts/" if step["type"]=="cli" else SCOPE)+step["file"]
def run_one(step,db,image,values,source,admin,ordinary,command=checked_command):
    login=step["login"];need(login=="admin" or login in LOGINS.values(),"UNBOUND_DATABASE_ROLE")
    if step["type"]=="sql":
        return psql(db,login,source,{**values,**step.get("vars",{})},ordinary,command)
    secret=secret_for(login,admin,ordinary)
    try:
        username="postgres" if login=="admin" else login
        frame={"url":"postgresql://"+username+":"+secret.decode("ascii")+"@127.0.0.1:5432/"+DB,
               "file":step["file"],"sha":digest(source),"args":step["args"]}
        return limited_node(image,"container:"+db,NODE_STEP,frame,command)
    finally:secret[:]=b"\0"*len(secret)
def protected_nologin(db,image,ordinary,command=checked_command):
    values=sorted(LOGINS.values())
    allroles=",".join("'"+name+"'"for name in values)
    check="select count(*) from pg_roles where rolname in ("+allroles+") and rolconnlimit=0;"
    need(psql(db,"admin",check.encode(),{},ordinary,command).strip()==b"9","RECONNECTION_FENCE_INCOMPLETE")
    preflight="select count(*) from pg_stat_activity where usename in ("+allroles+");"
    need(psql(db,"admin",preflight.encode(),{},ordinary,command).strip()==b"0","NEW_ROLE_SESSIONS_REMAIN")
    body=b"BEGIN;\n"+b"".join(("ALTER ROLE "+name+" NOLOGIN;\n").encode()for name in values)+b"COMMIT;\n"
    psql(db,"admin",body,{},ordinary,command)
    for name in values:
        count=("select count(*) from pg_roles where rolname='"+name+"' and not rolcanlogin and rolconnlimit=0;")
        need(psql(db,"admin",count.encode(),{},ordinary,command).strip()==b"1","LOGIN_NOT_FENCED")
        password=secret_for(name,None,ordinary)
        try:
            url="postgresql://"+name+":"+password.decode("ascii")+"@127.0.0.1:5432/"+DB
            answer=limited_node(image,"container:"+db,NODE_FENCE,{"url":url},command)
            need(answer.strip()==b"LOGIN_DISABLED_28000","RELEASE_LOGIN_REFUSAL_UNCONFIRMED")
        finally:password[:]=b"\0"*len(password)
def validate_observation(value,operation):
    need(isinstance(value,dict) and value.get("job")==JOB and value.get("operation_id")==operation and
         all(value.get(k) is True for k in ("admission_closed","writers_stopped","backup_restore_verified")),"OWNER_FENCE_OR_RESTORE_UNCONFIRMED")
    need(all(type(value.get(k)) is str and HASH.fullmatch(value[k])for k in
             ("database_container","identity_container","backup_receipt_sha256")) and value["database_container"]!=value["identity_container"],"WRONG_ORIGINAL_DATABASE_PAIR")
    return {k:value[k]for k in ("job","operation_id","database_container","identity_container","backup_receipt_sha256")}
def execute_database_plan(mode,*,release_root,contents_sha256,operation_id,receipt_root,check_owner,admin_password):
    """The real guardian calls this in-process while its authenticated original lease is held.

    No shell accepts a caller-supplied script or success flag. check_owner re-reads active
    original lease, closed admission, drained writers, backup/recovery and both live DB identities.
    The operation never starts a containerized application or reopens ingress.
    """
    need(os.geteuid()==0 and mode in {"install","verify","rollback"} and str(uuid.UUID(operation_id))==operation_id and
         HASH.fullmatch(contents_sha256) and callable(check_owner) and callable(admin_password),"FIXED_OWNER_REQUIRED")
    root=directory(release_root);folder=directory(receipt_root)
    need(stat.S_IMODE(folder.stat().st_mode)==0o700,"PRIVATE_OPERATION_DIRECTORY_REQUIRED")
    contents=public_file(root,"contents.json");need(digest(contents)==contents_sha256,"DIFFERENT_OFFLINE_PACKAGE")
    manifest=json.loads(contents);build=manifest["build"];files=manifest["files"];image=build["imageId"]
    need(manifest["format"]=="ido-offline-candidate-v1" and manifest["job"]==JOB and manifest["commit"]==build["repositoryBase"] and
         re.fullmatch("[a-f0-9]{40}",manifest["commit"]) and re.fullmatch("sha256:[a-f0-9]{64}",image),"UNBOUND_RELEASE")
    image=inspect_loaded_role(manifest,"node")
    def source(path):
        data=public_file(root,path);record=files[path]
        need(len(data)==record["bytes"] and digest(data)==record["sha256"],"ALTERED_RELEASE_MEMBER");return data
    baseline=validate_observation(check_owner(),operation_id)
    def guard():
        need(validate_observation(check_owner(),operation_id)==baseline and original_container()==baseline["database_container"],"ORIGINAL_OWNER_OR_DB_CHANGED")
    guard()
    orig=read_public(ORIGINAL,"runtime/linux-runtime-template.json")
    need(digest(orig)==SITE["template"] and digest(read_public(ORIGINAL,"ai-deployment-manifest.json"))==SITE["manifest"],"ORIGINAL_INPUT_CHANGED")
    values=bindings(json.loads(orig))
    flows={}
    for action in ("install","verify","rollback"):
        flow=json.loads(limited_node(image,"none",NODE_PLAN,{"mode":action,"bindings":values,"sha":digest(source("scripts/consumer-release-database-plan.mjs"))}))
        need(isinstance(flow,list) and len(flow)<=160 and len(flow)>0,"BAD_PLAN")
        for step in flow:
            need(step.get("type") in {"cli","sql"} and step.get("login") in {"admin",*LOGINS.values()} and re.fullmatch(r"[a-z0-9-]+\.(?:sql|mjs)",step["file"]),"ILLEGAL_STEP")
            if "vars" in step:need(set(step["vars"])=={"runtime_role"} and step["vars"]["runtime_role"] in (values["web_role"],values["ai_worker_role"]),"ILLEGAL_OVERRIDE")
            source(file_for(step))
        flows[action]=flow
    need(len(flows["verify"])==9 and {s["login"]for s in flows["verify"]}==set(LOGINS.values()),"NINE_REAL_LOGINS_REQUIRED")
    binding={"format":"ido-consumer-db-steps-v1","operation":operation_id,"commit":manifest["commit"],"contentsSha256":contents_sha256,
        "backup":baseline["backup_receipt_sha256"],"plans":digest(encode(flows))}
    flag=os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW
    fd=os.open(folder/"database-plan.lock",flag,0o600)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        loc=folder/"database-plan.json"
        if loc.exists():journal=json.loads(public_file(folder,loc.name,2_000_000))
        else:journal={"binding":binding,"completed":{"install":[],"verify":[],"rollback":[]},"inProgress":None,"finalFenceConfirmed":False}
        need(journal["binding"]==binding,"DIFFERENT_OPERATION_OR_DATABASE_PLAN")
        persist=lambda record:journal_write(folder,record)
        db=baseline["database_container"]
        def dispatch(step):
            if step["type"]=="sql" and step["login"]=="admin":
                def retain(xid):
                    journal["inProgress"]["transaction"]=xid;persist(journal)
                return transactional_sql(db,source(file_for(step)),{**values,**step.get("vars",{})},retain,guard)
            return run_one(step,db,image,values,source(file_for(step)),admin_password,role_secret)
        return drive(mode,flows,journal,persist,guard,dispatch,lambda:protected_nologin(db,image,role_secret),
            lambda xid:transaction_status(db,xid))
    finally:os.close(fd)
def drive(mode,flows,journal,write,guard,dispatch,finish_fence,check_transaction=None):
    complete=journal["completed"]
    if mode!="rollback":need(not complete["rollback"] and not journal["finalFenceConfirmed"],"ROLLBACK_ALREADY_STARTED")
    if mode=="verify":need(len(complete["install"])==len(flows["install"]),"INSTALLATION_INCOMPLETE")
    if mode=="rollback":need(len(complete["install"])==len(flows["install"]) and len(complete["verify"])==len(flows["verify"]),"PARTIAL_INSTALL_MUST_BE_DIAGNOSED")
    if journal["inProgress"]:
        # Only verify is read-only. A crash at a mutating step preserves its intent;
        # the original controller must obtain independent DB evidence before continuing.
        pending=journal["inProgress"]
        need(pending["mode"]==mode,"PENDING_OTHER_DATABASE_PHASE")
        if pending.get("transaction") is not None:
            guard()
            need(callable(check_transaction) and pending["index"]==len(complete[mode])+1 and
                 flows[mode][pending["index"]-1]["type"]=="sql" and pending["login"]=="admin" and
                 digest(encode(flows[mode][pending["index"]-1]))==pending["stepSha256"],"PENDING_TRANSACTION_IDENTITY_CHANGED")
            proof=check_transaction(pending["transaction"])
            need(proof in {"committed","aborted"},"DATABASE_TRANSACTION_REQUIRES_SETTLEMENT")
            if proof=="committed":complete[mode].append({k:v for k,v in pending.items() if k not in {"transaction","transactionPending"}})
            journal["inProgress"]=None;write(journal)
        else:
            need(mode=="verify" or pending.get("action")=="nologin" or pending.get("transactionPending") is True,
                 "MUTATION_OUTCOME_REQUIRES_DATABASE_RECONCILIATION")
    guard()
    for idx,step in enumerate(flows[mode]):
        mark={"mode":mode,"index":idx+1,"login":step["login"],"file":step["file"],"stepSha256":digest(encode(step))}
        if idx<len(complete[mode]):
            need(complete[mode][idx]==mark,"DATABASE_STEP_RECEIPT_CHANGED")
            if mode=="verify":
                guard()
                observed=dispatch(step).splitlines()
                need(observed.count((DB+"|"+step["login"]).encode())==1,"CURRENT_LOGIN_CAN_NO_LONGER_VERIFY")
                guard()
            continue
        guard();journal["inProgress"]=dict(mark)
        # A body cannot reach the server until this pre-XID intent has been
        # replaced with its real transaction ID by the production dispatcher.
        if step["type"]=="sql" and step["login"]=="admin" and check_transaction is not None:
            journal["inProgress"]["transactionPending"]=True
        write(journal)
        actual=dispatch(step)
        if mode=="verify":
            matches=[line for line in actual.splitlines() if line==(DB+"|"+step["login"]).encode()]
            need(len(matches)==1,"REAL_LOGIN_READBACK_INCOMPLETE")
        guard();complete[mode].append(mark);journal["inProgress"]=None;write(journal)
    if mode=="rollback" and not journal["finalFenceConfirmed"]:
        guard();journal["inProgress"]={"mode":"rollback","action":"nologin"};write(journal)
        finish_fence();guard();journal["finalFenceConfirmed"]=True;journal["inProgress"]=None;write(journal)
    return {"mode":mode,"steps":len(complete[mode]),"nineRealLoginChecks":len(complete["verify"]),
        "nineLoginsDisabledAndRefused":journal["finalFenceConfirmed"],"commit":journal["binding"]["commit"]}
if __name__=="__main__":
    raise SystemExit("Invoke execute_database_plan inside the original maintenance controller after confirmed backup and DB-only readiness.")

