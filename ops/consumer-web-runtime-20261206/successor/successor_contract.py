"""Ownership and public environment contract of the 0149 same-job successor. No secret values."""
from copy import deepcopy
from pathlib import PurePosixPath
import re

JOB = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + JOB
WEB = "ido_consumer_web"
AGENT = "ido_python_agent"
LOGIN = {"native-auth": "ido_native_identity", "deletion-worker": "ido_deletion_worker",
         "accounting": "ido_alipay_accounting", "management-book": "ido_management_book",
         "agent-scheduler":"ido_agent_scheduler", "crowdfunding-settler":"ido_crowdfunding_settler",
         "commerce-maintenance":"ido_commerce_maintenance"}
ENTRIES = {"native-auth": "native-identity-service.mjs", "deletion-worker": "account-deletion-worker.mjs",
           "accounting": "alipay-accounting-worker.mjs", "management-book": "management-book.mjs",
           "agent-scheduler":"agent-app-scheduler-worker.mjs", "crowdfunding-settler":"crowdfunding-settlement-worker.mjs",
           "commerce-maintenance":"commerce-maintenance-worker.mjs"}
START = tuple(ENTRIES)
STOP = ("edge", "api", *reversed(START), "agent", "identity", "app-db", "identity-db")
ROLE_UID = {**{s:1000 for s in ('api',*START)},'agent-scheduler':1001,'crowdfunding-settler':1002,'commerce-maintenance':1003}
LEGACY = {"accounting": ["/run/alipay-public","/run/ido-payment-socket"],
          "native-auth": ["/run/mobile-native-auth/api.json"],
          "deletion-worker": ["/var/lib/ido-account-deletion/journal","/run/ido-account-deletion/key"]}
BASE = "/run/ido-0149-successor/" + JOB
CHANNELS = {"identity-web": ("native-auth","api"), "identity-worker":("native-auth","deletion-worker"),
            "pay-web": ("accounting","api"), "management-web":("management-book","api")}
NEW = {r:{} for r in ("api", *START)}
for channel,(owner,consumer) in CHANNELS.items():
    for role in (owner,consumer):
        NEW[role]["/run/ido-channels/" + channel] = (BASE + "/channels/" + channel, role != owner)
        if channel != "management-web":
            NEW[role]["/run/ido-private/" + channel + ".token"] = (BASE + "/tokens/" + channel,True)
for role in START:
    NEW[role]["/run/ido-private/database.url"] = (BASE + "/login/" + role,True)


def bind(source,target,readonly):
    return {"type":"bind","source":source,"target":target,"read_only":readonly,"bind":{"create_host_path":False}}


def verify_new_mount(service, mount, observed):
    role=service["labels"]["io.ido.mobile-candidate-role"]
    target=mount["target"]
    if not (target.startswith("/run/ido-private/") or target.startswith("/run/ido-channels/") or mount["source"].startswith(BASE + "/")):
        return False
    value=NEW.get(role,{}).get(target)
    uid=ROLE_UID.get(role)
    if not value or not uid or mount != bind(value[0],target,value[1]) or service["user"] != f"{uid}:{uid}" or not service["read_only"]:
        raise ValueError("START_SUCCESSOR_MOUNT_SCOPE_INVALID")
    seen=[x for x in observed if x["Destination"]==target]
    if len(seen)!=1 or not (seen[0]["Type"]=="bind" and seen[0]["Source"]==value[0] and seen[0]["RW"] is (not value[1]) and seen[0].get("Propagation")=="rprivate"):
        raise ValueError("START_SUCCESSOR_ACTUAL_MOUNT_MISMATCH")
    return True


def add_channels(role, env):
    def pair(prefix, channel):
        env[prefix+"_SOCKET"]="/run/ido-channels/"+channel+"/service.sock"
        env[prefix+"_TOKEN_FILE"]="/run/ido-private/"+channel+".token"
    if role in ("api","native-auth"):
        pair("NATIVE_IDENTITY_WEB","identity-web")
    if role in ("deletion-worker","native-auth"):
        pair("NATIVE_IDENTITY_WORKER","identity-worker")
    if role in ("api","accounting"):
        env.update(PAYMENT_RUNTIME_DATABASE=DB,PAYMENT_RUNTIME_DB_ROLE=LOGIN["accounting"],
                   PAYMENT_RUNTIME_MODE="external" if role=="api" else "accounting")
        pair("PAYMENT_RUNTIME","pay-web")
    if role in ("api","management-book"):
        env["MANAGEMENT_READ_SOCKET"]="/run/ido-channels/management-web/service.sock"


def derive_template(original, image, revision, python_image=None):
    if not re.fullmatch("sha256:[0-9a-f]{64}",image) or not re.fullmatch("[0-9a-f]{40}",revision):
        raise ValueError("SUCCESSOR_RELEASE_IDENTITY")
    t=deepcopy(original); services=t["compose"]["services"]; api=services["api"]
    original_order=["edge","app-db","identity-db","identity","agent","api"]
    if t["lifecycle"]["startOrder"]!=original_order or set(services)!=set(original_order):
        raise ValueError("SUCCESSOR_BASE_ROLE_SHAPE")
    if api["container_name"] != "ido-mobile-candidate-v1-"+JOB+"-api" or api["labels"]["io.ido.mobile-candidate-deployment"]!=JOB or api["entrypoint"]!=["node","/candidate-start.mjs"]:
        raise ValueError("SUCCESSOR_BASE_JOB_MISMATCH")
    if api["user"]!="1000:1000" or not api["read_only"] or api["cap_drop"]!=["ALL"] or api["security_opt"]!=["no-new-privileges:true"]:
        raise ValueError("SUCCESSOR_BASE_ISOLATION_DRIFT")
    aenv=api["environment"].copy()
    assigned={r:[] for r in START}; kept=[]
    expected={"/candidate-start.mjs","/designer-bind-resources.mjs","/designer-deployment-contract.json"}
    for values in LEGACY.values(): expected.update(values)
    if {m["target"] for m in api["volumes"]}!=expected or len(api["volumes"])!=len(expected):
        raise ValueError("SUCCESSOR_BASE_MOUNTS_CHANGED")
    for m in api["volumes"]:
        role=next((r for r,mounts in LEGACY.items() if m["target"] in mounts),None)
        (assigned[role] if role else kept).append(m)
    dbopts=dict(ACCOUNT_DELETION_DATABASE_NAME=DB,ACCOUNT_DELETION_WEB_ROLE=WEB,
                ACCOUNT_DELETION_WORKER_ROLE=LOGIN["deletion-worker"],ACCOUNT_DELETION_IDENTITY_ROLE=LOGIN["native-auth"],
                ACCOUNT_DELETION_REMOVAL_CLIENT_ID="ido-native-accounts")
    oidc=("OIDC_ISSUER_URL","OIDC_AUDIENCE","OIDC_JWKS_URL")
    management=tuple(prefix+"_"+part for prefix in ("STORE","PLATFORM") for part in oidc+("OIDC_CLIENT_ID",))
    authenv={k:aenv[k] for k in oidc}
    managerenv={k:aenv[k] for k in (*management,"MANAGEMENT_ACCOUNTS_ENABLED")}
    agent_opts={k:v for k,v in aenv.items() if k.startswith(("AGENT_APP_","CANDIDATE_AGENT_APP_","AI_SERVICE_")) or k in (
        "AI_ENGINE_ENABLED","AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED","AI_INLINE_WORKER","AI_OPERATIONS_ENABLED","APP_ENV","APP_ORIGIN","APP_SCHEMA_VERSION","APP_RUNTIME_MODE",
        "CANDIDATE_PRIVATE_OPERATIONS_SCOPE","CANDIDATE_DESIGNER_ORDERS_ENABLED","CANDIDATE_DESIGNER_ORDER_HOST_PROFILE","CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED",
        "DISPLAY_PRODUCTS_ENABLED","VEHICLE_DISPLAY_ENABLED","CREATIVE_MATERIALS_ENABLED","SKIP_LOCAL_ENV_FILE","OBSERVABILITY_INLINE_WORKER",
        "MANAGEMENT_ACCOUNTS_ENABLED","MANAGEMENT_SUPERVISION_ENABLED","DESIGNER_ORDERS_IDENTITY_DOMAIN",
        "PAYMENT_QUERY_INLINE_WORKER","REFUND_COMMAND_INLINE_WORKER","API_SHUTDOWN_TIMEOUT_MS","LOG_LEVEL")}
    worker_binding={"AGENT_APP_WORKER_DATABASE":DB,"AGENT_APP_WORKER_DB_ROLE":LOGIN["agent-scheduler"]}
    crowd={"CROWDFUNDING_ENABLED":"true","CROWDFUNDING_WORKER_MODE":"isolated-v1","CROWDFUNDING_INLINE_WORKER":"false"}
    maintenance={"COMMERCE_MAINTENANCE_WORKER_MODE":"isolated-v1","COMMERCE_MAINTENANCE_INLINE_WORKER":"false",
                 "COMMERCE_MAINTENANCE_DB_ROLE":LOGIN["commerce-maintenance"],"COMMERCE_MAINTENANCE_DATABASE":DB}
    roleenv={
        "commerce-maintenance":{**maintenance,"COMMERCE_MAINTENANCE_DB_FILE":"/run/ido-private/database.url",
                 "NOTIFICATION_OUTBOX_POLL_MS":aenv.get("NOTIFICATION_OUTBOX_POLL_MS","2000"),
                 "ORDER_AUTO_RECEIPT_DAYS":aenv.get("ORDER_AUTO_RECEIPT_DAYS","7"),
                 "NOTIFICATION_OUTBOX_MAX_AGE_HOURS":aenv.get("NOTIFICATION_OUTBOX_MAX_AGE_HOURS","72")},
        "agent-scheduler":{**agent_opts,**authenv,**worker_binding,"AGENT_APP_PROCESS_MODE":"worker","AGENT_APP_WORKER_DSN_FILE":"/run/ido-private/database.url"},
        "crowdfunding-settler":{**crowd,"CROWDFUNDING_SETTLER_DATABASE":DB,"CROWDFUNDING_SETTLER_DB_ROLE":LOGIN["crowdfunding-settler"],
                               "CROWDFUNDING_SETTLER_DATABASE_URL_FILE":"/run/ido-private/database.url","CROWDFUNDING_SETTLE_POLL_MS":aenv.get("CROWDFUNDING_SETTLE_POLL_MS","60000")},
        "native-auth":{**authenv,**dbopts,"ACCOUNT_DELETION_MODE":"identity","NATIVE_IDENTITY_DATABASE_URL_FILE":"/run/ido-private/database.url",
            **{k:aenv[k] for k in ("MOBILE_NATIVE_ACCOUNTS_URL","MOBILE_NATIVE_AUTH_CONFIG_PATH")}},
        "deletion-worker":{**authenv,**dbopts,"ACCOUNT_DELETION_MODE":"worker","ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE":"/run/ido-private/database.url",
            **{k:aenv[k] for k in ("ACCOUNT_DELETION_RECOVERY_REQUIRED","ACCOUNT_DELETION_JOURNAL_SCOPE","ACCOUNT_DELETION_JOURNAL_KEY_PATH","ACCOUNT_DELETION_JOURNAL_DIRECTORY")}},
        "accounting":{**authenv,**managerenv,"PAYMENT_RUNTIME_DATABASE_URL_FILE":"/run/ido-private/database.url",
            "ALIPAY_SERVER_CONFIG_PATH":aenv["ALIPAY_SERVER_CONFIG_PATH"]},
        "management-book":{**managerenv,"MANAGEMENT_READ_DATABASE":DB,"MANAGEMENT_READ_DB_ROLE":LOGIN["management-book"],
            "MANAGEMENT_READ_DATABASE_URL_FILE":"/run/ido-private/database.url"},
    }
    for optional in ("DEPLOYMENT_SCOPE","PAYMENT_RUNTIME_ALERT_PROVIDER"):
        if optional in aenv: roleenv["accounting"][optional]=aenv[optional]
    for r in START:
        service=deepcopy(api)
        service.update(container_name=api["container_name"][:-3]+r,image=image,
            entrypoint=["node","/app/server/successor-role-start.mjs",r],command=[],
            environment={**roleenv[r],"APP_RELEASE_SHA":revision},volumes=list(assigned[r]),
            user=f"{ROLE_UID[r]}:{ROLE_UID[r]}",networks=["app-data","backend","ai-egress"] if r in ("native-auth","accounting","agent-scheduler") else ["app-data","backend"] if r=="management-book" else ["app-data"])
        # Management JWT keys are fetched through the original issuer/JWKS; the isolated
        # deletion worker connects solely to Postgres and its bound local identity socket.
        service["labels"]["io.ido.mobile-candidate-role"]=r
        service["healthcheck"]={"test":["CMD-SHELL","node /app/server/successor-role-start.mjs "+r+" --check"],"interval":"1s","timeout":"3s","retries":60}
        if service.get("ports") or service.get("privileged"): raise ValueError("SUCCESSOR_EXTRA_EXPOSURE")
        add_channels(r,service["environment"])
        service["volumes"] += [bind(src,dst,ro) for dst,(src,ro) in NEW[r].items()]
        services[r]=service
    for k in ("MOBILE_NATIVE_AUTH_CONFIG_PATH","MOBILE_NATIVE_ACCOUNTS_URL","ALIPAY_SERVER_CONFIG_PATH","ACCOUNT_DELETION_JOURNAL_DIRECTORY",
              "ACCOUNT_DELETION_JOURNAL_KEY_PATH","ACCOUNT_DELETION_JOURNAL_SCOPE","ACCOUNT_DELETION_RECOVERY_REQUIRED"):
        del api["environment"][k]
    api["environment"].update(dbopts,WEB_CONSUMER_IDENTITY_SYNC="restricted-v1",ACCOUNT_DELETION_MODE="external",APP_RELEASE_SHA=revision)
    api["environment"].update(crowd,**worker_binding,AGENT_APP_PROCESS_MODE="external")
    api["environment"].update(maintenance)
    api["image"]=image;add_channels("api",api["environment"])
    if python_image is not None:
        if not re.fullmatch("sha256:[0-9a-f]{64}",python_image):raise ValueError("SUCCESSOR_PYTHON_IMAGE")
        services["agent"]["image"]=python_image
        services["agent"]["environment"]["AI_ISOLATED_DATABASE_ROLE"]=AGENT
    api["volumes"]=kept+[bind(src,dst,ro) for dst,(src,ro) in NEW["api"].items()]
    t["lifecycle"].update(startOrder=original_order[:-1]+list(START)+["api"],stopOrder=list(STOP))
    if t["volumes"]!=original["volumes"] or t["networks"]!=original["networks"]: raise ValueError("SUCCESSOR_PERSISTENCE_CHANGED")
    return t

