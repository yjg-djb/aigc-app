"""Register this release's nine sealed, ordinary logins on the original business database."""
import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import subprocess

from prepare_role_credentials import DESTINATION, LOGINS, systemd, unpack, validate_folder
from successor_contract import DB, JOB


def verifier(password):
    # Generated credentials contain only printable ASCII hex, which is unchanged by SASLprep.
    salt = secrets.token_bytes(16)
    iterations = 32768
    salted = hashlib.pbkdf2_hmac("sha256", password, salt, iterations)
    client = hmac.digest(salted, b"Client Key", "sha256")
    stored = hashlib.sha256(client).digest()
    server = hmac.digest(salted, b"Server Key", "sha256")
    enc = lambda value: base64.b64encode(value).decode("ascii")
    return f"SCRAM-SHA-256${iterations}:{enc(salt)}${enc(stored)}:{enc(server)}"


def registration_sql(database, job, credentials):
    if database != DB or job != JOB or set(credentials) != set(LOGINS.values()):
        raise ValueError("INCORRECT_DATABASE_LOGIN_SET")
    entries = []
    for role in sorted(credentials):
        password, sealed_digest = credentials[role]
        if not re.fullmatch(rb"[a-f0-9]{64}", password) or not re.fullmatch(r"[a-f0-9]{64}", sealed_digest):
            raise ValueError("INCORRECT_DATABASE_LOGIN_INPUT")
        entries.append(f"{role}\t{verifier(password)}\tido-consumer-v1/{job}/{sealed_digest}")
    # COPY carries credential verifiers through stdin. No password goes into process arguments or SQL text.
    return ("BEGIN;\nSET LOCAL search_path=pg_catalog,pg_temp;\nSET LOCAL lock_timeout='8s';\n"
            "SELECT pg_advisory_xact_lock(6296,14905);\n"
            "CREATE TEMP TABLE ido_new_logins(role_name name PRIMARY KEY,proof text NOT NULL,marker text NOT NULL) ON COMMIT DROP;\n"
            "COPY pg_temp.ido_new_logins FROM STDIN;\n" + "\n".join(entries) + "\n\\.\n" + f"""
DO $register$
DECLARE candidate record; previous integer;
BEGIN
 IF current_database()<>'{DB}' OR session_user<>current_user OR
    NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper) OR
    NOT EXISTS(SELECT FROM public.app_schema_migrations WHERE id='0149_ai_experience_admission') OR
    (SELECT count(*) FROM pg_temp.ido_new_logins)<>9
 THEN RAISE EXCEPTION 'Unexpected original business database or owner'; END IF;
 SELECT count(*) INTO previous FROM pg_roles r JOIN pg_temp.ido_new_logins i ON i.role_name=r.rolname;
 IF previous NOT IN (0,9) THEN RAISE EXCEPTION 'Partial or unrelated business login set'; END IF;
 FOR candidate IN SELECT * FROM pg_temp.ido_new_logins ORDER BY role_name LOOP
   IF previous=0 THEN
     EXECUTE format('CREATE ROLE %I LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
       candidate.role_name,candidate.proof);
     EXECUTE format('COMMENT ON ROLE %I IS %L',candidate.role_name,candidate.marker);
   ELSIF NOT EXISTS(SELECT FROM pg_roles r WHERE r.rolname=candidate.role_name AND
     shobj_description(r.oid,'pg_authid')=candidate.marker AND r.rolcanlogin AND r.rolconnlimit<>0 AND
     NOT (r.rolinherit OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
     AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid))
   THEN RAISE EXCEPTION 'Conflicting existing business login'; END IF;
 END LOOP;
END $register$;
COMMIT;
SELECT 'FIXED_BUSINESS_LOGINS_REGISTERED';
""").encode("ascii")


def original_container():
    from derive_owner import SITE, read_public, sha
    root = Path("/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1")
    member = "runtime/linux-runtime-template.json"
    raw = read_public(root, member)
    manifest = read_public(root, "ai-deployment-manifest.json")
    if sha(manifest) != SITE["manifest"] or sha(raw) != SITE["template"]:
        raise ValueError("ORIGINAL_JOB_CHANGED")
    plan = json.loads(raw)["compose"]
    source = plan["services"]["app-db"]
    name = "ido-mobile-candidate-v1-" + JOB + "-app-db"
    if source["container_name"] != name or source["environment"]["POSTGRES_DB"] != DB:
        raise ValueError("ORIGINAL_DATABASE_CHANGED")
    volume = plan["volumes"]["app-db"]
    if volume != {"external":True, "name":name}:
        raise ValueError("UNEXPECTED_ORIGINAL_VOLUME")
    fmt = '{{json .Id}} {{json .Image}} {{index .Config.Labels "io.ido.mobile-candidate-deployment"}} {{index .Config.Labels "io.ido.mobile-candidate-role"}} {{.State.Running}} {{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}:{{.RW}}{{end}}{{end}}'
    result = subprocess.run(["/usr/bin/docker","--host=unix:///var/run/docker.sock","container","inspect","--format",fmt,name],
                            check=True, capture_output=True, timeout=8).stdout.decode().split()
    if len(result)!=6 or result[2:] != [JOB,"app-db","true","volume:"+name+":true"] or json.loads(result[1])!="sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b":
        raise ValueError("ORIGINAL_DATABASE_CONTAINER_CHANGED")
    ident = json.loads(result[0])
    if not re.fullmatch("[a-f0-9]{64}",ident):
        raise ValueError("DATABASE_CONTAINER_ID_INVALID")
    return ident


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=["register"])
    parser.parse_args()
    try:
        if os.getuid()!=0: raise ValueError("ORIGINAL_OWNER_REQUIRED")
        container=original_container()
        validate_folder(DESTINATION,systemd)
        credentials={}
        for name,role in LOGINS.items():
            sealed=(DESTINATION/(name+".cred")).read_bytes()
            credentials[role]=(unpack(name,systemd("decrypt",name,sealed)),hashlib.sha256(sealed).hexdigest())
        body=registration_sql(DB,JOB,credentials)
        args=["/usr/bin/docker","--host=unix:///var/run/docker.sock","exec","-i","--user","postgres",container,
              "psql","-X","--no-password","-qAt","-v","ON_ERROR_STOP=1","-h","/var/run/postgresql","-U","postgres","-d",DB]
        result=subprocess.run(args,input=body,capture_output=True,timeout=35)
        if result.returncode or result.stdout.strip()!=b"FIXED_BUSINESS_LOGINS_REGISTERED":
            raise ValueError("DATABASE_LOGIN_REGISTRATION_UNCONFIRMED")
    except (OSError, ValueError, subprocess.SubprocessError):
        raise SystemExit("BUSINESS_LOGIN_REGISTRATION_FAILED") from None
    print(json.dumps({"status":"registered","database":DB,"roles":len(LOGINS)}))
