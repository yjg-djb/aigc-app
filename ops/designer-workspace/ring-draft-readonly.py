"""Read the requesting user's named ring draft. No writes, generation or restart."""
import hashlib, json, os, re, socket, subprocess, sys
ID = "34bcd68236c945dcaa6c181b1d505867"
REALM = "ido-candidate-" + ID
ISSUER = "https://staging.fcztcx.com/mobile-candidate/auth/realms/" + REALM
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
IMAGES = {"api": "sha256:85bb7786d2f0ceef91a26af85efee1a121f097099a88a7f584ac9976b35beb12",
          "app-db": "sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b"}
def require(ok, code):
    if not ok: raise ValueError(code)
def run(args, data=None):
    p=subprocess.run(["/usr/bin/docker","--host","unix:///var/run/docker.sock",*args],
        input=data,text=True,encoding="utf-8",capture_output=True,timeout=20,env=ENV)
    require(p.returncode==0 and len(p.stdout.encode())<=262144,"READ_FAILED")
    return p.stdout
def inspect():
    answer={}
    for role in ["api","app-db","identity-db"]:
        fmt='{{json .Id}}|{{json .Image}}|{{json .State.Running}}|{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}}|{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}'
        value=[json.loads(v) for v in run(["inspect","--type","container","--format",fmt,"ido-mobile-candidate-v1-"+ID+"-"+role]).strip().split("|")]
        require(value[2:]==[True,ID,role] and (role not in IMAGES or value[1]==IMAGES[role]),"RUNTIME_CHANGED")
        answer[role]=value[0]
    return answer
def query(container, db, user, sql):
    text="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SET LOCAL search_path=pg_catalog,public;\n"+sql+"\nROLLBACK;"
    return json.loads(run(["exec","-i","--user","postgres",container,"psql","-X","--no-password","-h","/var/run/postgresql",
        "-U",user,"-d",db,"-qAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=sqlstate"],text))
NODE = r"""
import {compileDesignerGeneration} from '/app/server/context/designer-generation.ts';
import {agentAdmissionDiagnostic} from '/app/server/context/agent-admission-diagnostic.ts';
let raw=''; for await(const chunk of process.stdin){raw+=chunk;if(raw.length>262144)throw Error('LIMIT');}
const input=JSON.parse(raw), output=[];
for(const turn of input.turns){
 const value={createdAt:turn.createdAt,state:turn.state,intentState:turn.intentState,failure:turn.failure,
   message:turn.message,reply:turn.result?.reply,designStatus:turn.result?.status};
 if(turn.result?.status==='ready_to_generate'){
  const command=compileDesignerGeneration({id:input.id,version:turn.version,template:input.template,design:turn.result},
    {idempotencyKey:turn.id,expectedVersion:turn.version,expectedPriceVersion:'diagnostic-readonly'});
  value.admission=agentAdmissionDiagnostic(turn.id,command.input);
  const matches=[];
  function visit(v,path){if(typeof v==='string'&&/仿制|高仿|商标|logo|trademark|名人|celebrity/iu.test(v))
    matches.push({field:path,text:v.slice(0,600)});
    else if(Array.isArray(v))v.forEach((x,i)=>visit(x,path+'['+i+']'));
    else if(v&&typeof v==='object')Object.entries(v).forEach(([k,x])=>visit(x,path+'.'+k));}
  visit(command.input,'$'); value.reviewText=matches.slice(0,12);
 }
 output.push(value);
}
console.log(JSON.stringify({status:'IDO_RING_DRAFT_READONLY_OK',scope:'user-confirmed-phone-and-latest-ring-draft',turns:output},null,2));
"""
def main():
    require(os.geteuid()==0 and socket.gethostname().split(".")[0]=="ido-staging-app-01","WRONG_HOST")
    phone=sys.argv[1] if len(sys.argv)==2 else ""
    require(re.fullmatch(r"1[3-9][0-9]{9}",phone),"PHONE_REQUIRED")
    before=inspect()
    # Operator-created password accounts use the phone as username without phone attributes.
    # Match only the supplied login identifier or a verified phone binding in this consumer realm.
    owner=query(before["identity-db"],"keycloak","keycloak",f"""
select coalesce(jsonb_agg(u.id),'[]'::jsonb) from user_entity u join realm r on r.id=u.realm_id
where r.name='{REALM}' and u.enabled=true
and (u.username in('{phone}','+86{phone}') or (
 exists(select 1 from user_attribute a where a.user_id=u.id and a.name='phone_number' and a.value in('{phone}','+86{phone}'))
 and exists(select 1 from user_attribute a where a.user_id=u.id and a.name='phone_number_verified' and a.value='true')));
""")
    require(len(owner)>0,"ACCOUNT_NOT_FOUND")
    require(len(owner)==1,"ACCOUNT_AMBIGUOUS")
    require(re.fullmatch(r"[a-f0-9-]{36}",owner[0]),"ACCOUNT_ID_INVALID")
    profiles=query(before["app-db"],"ido_mobile_candidate_"+ID,"postgres",f"""
select coalesce(jsonb_agg(id),'[]'::jsonb) from public.profiles
where identity_subject='{owner[0]}' and identity_issuer='{ISSUER}' and account_domain='consumer';
""")
    require(len(profiles)==1 and re.fullmatch(r"[a-f0-9-]{36}",profiles[0]),"PROFILE_NOT_UNIQUE")
    data=query(before["app-db"],"ido_mobile_candidate_"+ID,"postgres",f"""
with chosen as (
 select s.* from public.ai_designer_sessions s where s.user_id='{profiles[0]}'::uuid
 and s.template->>'title' like '%戒%'
 and exists(select 1 from public.ai_designer_turns t where t.session_id=s.id and t.user_id=s.user_id
   and t.message like '%zz&pp%' and t.created_at>clock_timestamp()-interval '30 days')
 order by s.updated_at desc,s.id desc limit 1
), recent as (
 select t.*,i.state intent_state,i.failure_code intent_failure from public.ai_designer_turns t
 join chosen c on c.id=t.session_id and c.user_id=t.user_id
 left join designer_generation.intents i on i.id=t.id and i.user_id=t.user_id
 order by t.created_at desc,t.id desc limit 6
)
select jsonb_build_object('readOnly',current_setting('transaction_read_only'),
 'id',(select id from chosen),'template',(select template from chosen),
 'turns',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'createdAt',r.created_at,
 'state',r.state,'version',r.expected_version+1,'intentState',r.intent_state,
 'failure',coalesce(r.intent_failure,r.failure_code),'message',r.message,'result',r.result)
 order by r.created_at) from recent r),'[]'::jsonb));
""")
    require(data["readOnly"]=="on" and data["id"] and data["turns"],"DRAFT_NOT_FOUND")
    report=run(["exec","-i",before["api"],"node","--experimental-strip-types","--input-type=module","-e",NODE],json.dumps(data))
    require(inspect()==before,"RUNTIME_CHANGED")
    print(report)
    print("databaseWrites=0 servicesRestarted=0 paidCalls=0 mobileBuilds=0")
if __name__ == "__main__":
    try:
        main()
    except (ValueError,KeyError,OSError,subprocess.SubprocessError) as e:
        code=str(e) if isinstance(e,ValueError) and re.fullmatch("[A-Z_]{1,64}",str(e)) else type(e).__name__
        print("IDO_RING_DRAFT_READONLY_FAILED "+code); raise SystemExit(1)
