"""Fixed read-only snapshot and strict activation classification for the host.
No worker-provided SQL, secrets, database writes or authorization defaults.
"""
import hashlib
import json
import re

CHECKSUM='b1eb145cdd63498011037939e4575bd53883d24496e5f11b1dc64b858e0d4f9e'
PREFIX="BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='5s';\n"
def require(value):
    if value is not True: raise ValueError('AI_ACTIVATION_READBACK_REFUSED')
def encoded(value): return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def digest(value): return hashlib.sha256(encoded(value)).hexdigest()
def ordered_digest(value): return hashlib.sha256(json.dumps(value,separators=(',',':')).encode()).hexdigest()


def sql(plan):
    require(isinstance(plan['maintenanceId'],str) and re.fullmatch('[a-f0-9-]{36}',plan['maintenanceId']) is not None)
    require(isinstance(plan['probeId'],str) and re.fullmatch('[a-f0-9-]{36}',plan['probeId']) is not None)
    data_id=ordered_digest(dict(scopeHash=plan['reviewScope'],probeId=plan['probeId']))
    return PREFIX+"""SELECT json_build_object('identity',json_build_array('ido-designer-maintenance-database-v1',
 c.system_identifier::text,d.oid::text,d.datname),'now',extract(epoch from clock_timestamp()),
 'installed',to_regnamespace('ai_operations') IS NOT NULL) FROM pg_control_system() c
 CROSS JOIN pg_database d WHERE d.datname=current_database();
SELECT to_regnamespace('ai_operations') IS NOT NULL AS installed \\gset
\\if :installed
SELECT json_build_object(
 'versions',(SELECT json_agg(t) FROM ai_operations.schema_version t),
 'settings',(SELECT row_to_json(t) FROM ai_operations.settings t WHERE singleton=true),
 'bindings',(SELECT json_agg(t ORDER BY capability) FROM ai_operations.bindings t),
 'callCount',(SELECT count(*) FROM ai_operations.calls),
 'call',(SELECT row_to_json(t) FROM ai_operations.calls t WHERE capability='review' AND intent='"""+data_id+"""'),
 'review',(SELECT row_to_json(t) FROM ai_agent_safety_reviews t WHERE data_id='"""+data_id+"""'),
 'orderedTimes',(SELECT r.completed_at>=c.reserved_at AND c.reserved_at>=b.created_at
 AND r.completed_at<=clock_timestamp() FROM ai_agent_safety_reviews r
 JOIN ai_operations.calls c ON c.capability='review' AND c.intent=r.data_id
 JOIN ai_operations.bindings b ON b.capability='review' AND b.acceptance_data_id=r.data_id WHERE r.data_id='"""+data_id+"""'),
 'audit',(SELECT json_agg(t ORDER BY created_at,id) FROM
 (SELECT action,permission,actor_id,metadata,after_state,created_at,id FROM platform_admin_audit_events
 WHERE source_event_key IN ('ai-activation:"""+plan['maintenanceId']+""":activation-prepared',
 'ai-activation:"""+plan['maintenanceId']+""":activated','ai-activation:"""+plan['maintenanceId']+""":activation-paused')) t));
\\endif
ROLLBACK;
"""


def read(common,source,expected_identity,plan,guard):
    require(guard() is True)
    before=source();require(set(before)=={'containerId','image','user','database'})
    require(re.fullmatch('[a-f0-9]{64}',before['containerId']) is not None)
    observed=common.inspect('container',before['containerId'])
    raw=common.docker(['exec','-i','--user','postgres',before['containerId'],'psql','-X','--no-password','-h','/var/run/postgresql',
        '-p','5432','-U',before['user'],'-d',before['database'],'-qAt','-v','ON_ERROR_STOP=1'],sql(plan).encode(),timeout=15,limit=65536)
    # PostgreSQL json_agg may insert formatting newlines inside a JSON value.
    # Decode complete values; a physical line is not a result-row boundary.
    remaining=raw.decode();rows=[];decoder=json.JSONDecoder()
    while remaining.strip():
        require(len(rows)<2)
        remaining=remaining.lstrip();value,end=decoder.raw_decode(remaining)
        rows.append(value);remaining=remaining[end:]
    require(len(rows) in (1,2) and ordered_digest(rows[0]['identity'])==expected_identity)
    require(rows[0]['identity'][-1]==before['database'] and type(rows[0]['installed']) is bool)
    require(len(rows)==(2 if rows[0]['installed'] else 1))
    require(source()==before)
    after=common.inspect('container',before['containerId'])
    require(all(observed[k]==after[k] for k in ('Id','Image','RestartCount'))
            and observed['State']['StartedAt']==after['State']['StartedAt'] and after['State']['Running'] is True)
    require(guard() is True)
    return {'database':rows[0],'operations':rows[1] if len(rows)==2 else None}


def classify(snapshot,plan,policy,*,reserved=False):
    """Returns the exact dispatch request, or True for committed activation.
    Any exception means no authority to dispatch/start; it is not a schema repair.
    """
    from datetime import datetime
    p=plan;value=snapshot['operations'];require(snapshot['database']['installed'] is True and isinstance(value,dict))
    require(value['versions']==[{'version':1,'checksum':CHECKSUM}])
    data_id=ordered_digest(dict(scopeHash=p['reviewScope'],probeId=p['probeId']))
    input_sha=ordered_digest(dict(probeId=p['probeId'],sha256=p['probeSha256'],byteLength=p['probeBytes'],contentType='image/png'))
    expected=[('dialogue',p['dialogueScope'],digest(dict(provider=p['dialogueProvider'],model=p['dialogueModel'])),None),
        ('image',p['modelScope'],p['modelPolicy'],None),('vision',p['modelScope'],p['modelPolicy'],None),
        ('review',p['reviewScope'],p['reviewScope'],data_id)]
    require(sorted((r['capability'],r['scope'],r['policy_sha256'],r['acceptance_data_id']) for r in value['bindings'])==sorted(expected))
    settings=value['settings'];require(settings['enabled'] is True and settings['version']==(2 if reserved else 3))
    limits=dict(dialogue_limit=0,image_limit=0,vision_limit=0,review_limit=1) if reserved else p['limits']
    require(all(settings[k]==v for k,v in limits.items()))
    call,review=value['call'],value['review'];require(value['callCount']==1 and isinstance(call,dict) and isinstance(review,dict))
    require(all(call[k]==v for k,v in dict(capability='review',intent=data_id,fingerprint=input_sha,scope=p['reviewScope'],policy_sha256=p['reviewScope'],settings_version=2).items()))
    require(all(review[k]==v for k,v in dict(data_id=data_id,scope_hash=p['reviewScope'],input_sha256=input_sha,sha256=p['probeSha256'],purpose='probe',policy_version=policy).items()))
    actions=['ai.operations.activation-prepared']+([] if reserved else ['ai.operations.activated'])
    require([row['action'] for row in value['audit']]==actions)
    for row in value['audit']:
        require(row['actor_id'] is None and row['permission']=='maintenance.ai.activate' and row['metadata']['plan']==p
                and row['metadata']['fingerprint']==digest(p) and row['metadata']['actorKind']=='maintenance')
    if reserved:
        require(snapshot['database']['now']<datetime.fromisoformat(p['deadline'].replace('Z','+00:00')).timestamp())
        require(review['state']=='started' and review['decision'] is None and review['review_id'] is None)
        return dict(maintenanceId=p['maintenanceId'],activationFingerprint=digest(p),dataId=data_id,scopeHash=p['reviewScope'],
                    inputSha256=input_sha,sha256=p['probeSha256'],policyVersion=policy,dispatchToken=review['dispatch_token'])
    require(review['state']=='completed' and review['decision']=='allow' and value['orderedTimes'] is True
            and isinstance(review['review_id'],str) and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._-]{0,127}',review['review_id']) is not None)
    return True
