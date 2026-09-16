"""One explicitly authorized review probe, before any service shutdown.

check is read-only. renew spends at most one provider call; an immutable intent
prevents re-dispatch after uncertain completion. Historical receipts stay intact.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import types

ID = '34bcd68236c945dcaa6c181b1d505867'
CONTROL = Path('/srv/ido-mobile-candidate-v1/management-switch-20260913-v2/switch-management-runtime.py')
CONTROL_SHA = '913e80ef63a0e6fe8aea16acf34b61bd0db32497e82243a94f2c12cb978cc45a'
DELIVERY_SHA = '546197ecc00b05110d8942b5a98b7799cffb50f887e007515b5d8ff8494b4d0d'
PROGRESS_SHA = '6e19a20f6518fdb89447d090740fa686d3dec6ad07c00106f39e1f1ba2fefe30'
OLD_ACCEPTANCE = 'f6d938d899d14c6a68756f17777200070e8eb48ba3ff5588809f9b212fff9803'
EXPECTED_NODE_SHA = 'b2c9b83cc341b025c863070300304e2d3ec8b3b0bbd937deb9e735b490875115'
SCOPE = '3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528'
NEW_PROBE = '8d591f34-0bd9-4b51-940f-d05261f0a67a'
DIRECTORY = Path('/var/lib/ido-media-repair-review-20260916-v1')
API_IMAGE = 'sha256:addae3c782c690b80f7a1cb4468e750e58733593f9a966bfa588803ce1e19563'


def require(value, code):
    if not value:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def load_control():
    for path in (CONTROL.parent, *CONTROL.parent.parents):
        st = path.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022, 'MANAGEMENT_CONTROL_DIRECTORY')
    st = CONTROL.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_nlink == 1 and not st.st_mode & 0o022,
            'MANAGEMENT_CONTROL_FILE')
    raw = CONTROL.read_bytes()
    require(sha(raw) == CONTROL_SHA, 'MANAGEMENT_CONTROL_CHANGED')
    module = types.ModuleType('management_review_control')
    module.__file__ = str(CONTROL)
    exec(compile(raw, str(CONTROL), 'exec'), module.__dict__)
    return module.operator(DELIVERY_SHA)


def snapshot(op):
    scope = op.database("SELECT json_build_object('scope',scope_hash) FROM ai_agent_safety_reviews "
                        "WHERE data_id='" + OLD_ACCEPTANCE + "';")['scope']
    require(scope == SCOPE, 'MANAGEMENT_REVIEW_SCOPE_INVALID')
    acceptance = sha(json.dumps({'scopeHash': scope, 'probeId': NEW_PROBE}, separators=(',', ':')).encode())
    value = op.database(f"""SELECT json_build_object(
      'scopeHash','{scope}','acceptanceId','{acceptance}',
      'maxCalls',(SELECT max_calls FROM ai_agent_safety_budgets WHERE scope_hash='{scope}'),
      'used',(SELECT count(*) FROM ai_agent_safety_reviews WHERE scope_hash='{scope}'),
      'otherCount',(SELECT count(*) FROM ai_agent_safety_reviews WHERE scope_hash='{scope}' AND data_id<>'{acceptance}'),
      'unresolved',(SELECT count(*) FROM ai_agent_safety_reviews WHERE scope_hash='{scope}' AND state IN('started','uncertain')),
      'newState',(SELECT state FROM ai_agent_safety_reviews WHERE data_id='{acceptance}'),
      'newAllowed',EXISTS(SELECT 1 FROM ai_agent_safety_reviews WHERE data_id='{acceptance}' AND scope_hash='{scope}'
        AND purpose='probe' AND state='completed' AND decision='allow'),
      'newFresh',EXISTS(SELECT 1 FROM ai_agent_safety_reviews WHERE data_id='{acceptance}'
        AND completed_at>clock_timestamp()-interval '23 hours 30 minutes' AND completed_at<=clock_timestamp()),
      'historySha256',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(r) ORDER BY data_id),'[]'::jsonb)::text,'UTF8')),'hex')
        FROM ai_agent_safety_reviews r WHERE data_id<>'{acceptance}'),
      'budgetsSha256',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY scope_hash),'[]'::jsonb)::text,'UTF8')),'hex')
        FROM ai_agent_safety_budgets b));""")
    return value


def validate(value, *, after=False):
    require(value['maxCalls'] == 18 and value['otherCount'] == 11 and value['unresolved'] == 2,
            'MANAGEMENT_REVIEW_BUDGET_CHANGED')
    require(value['newState'] in (None, 'completed'), 'MANAGEMENT_REVIEW_UNCERTAIN_DO_NOT_RETRY')
    if value['newState'] is None:
        require(value['used'] == 11 and not after, 'MANAGEMENT_REVIEW_NEW_PROOF_REQUIRED')
    else:
        require(value['used'] == 12 and value['newAllowed'] is True and value['newFresh'] is True,
                'MANAGEMENT_REVIEW_PROOF_INVALID')
    require(all(re.fullmatch('[a-f0-9]{64}', value[key]) for key in ('scopeHash', 'acceptanceId', 'historySha256', 'budgetsSha256')),
            'MANAGEMENT_REVIEW_SNAPSHOT_INVALID')


def preserve(before, after):
    validate(before)
    validate(after, after=True)
    require(all(before[k] == after[k] for k in ('scopeHash', 'acceptanceId', 'historySha256', 'budgetsSha256', 'otherCount')),
            'MANAGEMENT_REVIEW_HISTORY_CHANGED')


def run(mode, node_source):
    require(mode in ('check', 'renew'), 'MANAGEMENT_REVIEW_MODE_INVALID')
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'MANAGEMENT_REVIEW_WRONG_TARGET')
    require(isinstance(node_source, str) and node_source.count(NEW_PROBE) == 1 and sha(node_source.encode()) == EXPECTED_NODE_SHA, 'MANAGEMENT_REVIEW_SOURCE_INVALID')
    op = load_control()
    try:
        op.acquire()
        require(sha(canonical(op.progress.value)) == PROGRESS_SHA, 'MANAGEMENT_REVIEW_BASELINE_CHANGED')
        state, folder = op.state()
        require(state['status'] == 'ready' and folder == op.after, 'MANAGEMENT_REVIEW_RUNTIME_CHANGED')
        require(op.progress.value['revision'] == 214 and op.progress.value['phase'] == 'opened', 'MEDIA_REVIEW_PROGRESS_CHANGED')
        require(folder == Path('/srv/ido-mobile-candidate-v1/management-20260913-v2'), 'MEDIA_REVIEW_FOLDER_CHANGED')
        schema = op.database("SELECT json_build_object('schema',max(id),'count',count(*)) FROM app_schema_migrations;")
        require(schema == {'schema': '0123_management_account_domains', 'count': 123}, 'MEDIA_REVIEW_SCHEMA_CHANGED')
        before = snapshot(op)
        validate(before)
        source_sha = sha(node_source.encode())
        intent = {'format': 'ido-media-repair-startup-review-v1', 'sourceSha256': source_sha,
                  'progressSha256': PROGRESS_SHA, 'probeId': NEW_PROBE, 'before': before, 'maximumAdditionalCalls': 1}
        if mode == 'check':
            return {'status': 'review-renewal-preflight-passed', 'readOnly': True, 'snapshot': before,
                    'sourceSha256': source_sha, 'moderationPosts': 0, 'serviceSwitches': 0}
        C = op.C
        if not DIRECTORY.exists():
            DIRECTORY.mkdir(mode=0o700)
        C.directory(DIRECTORY)
        require(stat.S_IMODE(DIRECTORY.lstat().st_mode) == 0o700, 'MANAGEMENT_REVIEW_DIRECTORY_INVALID')
        path = DIRECTORY / 'intent.json'
        if path.exists():
            previous = json.loads(C.read(path, mode=0o400))
            require(previous['sourceSha256'] == source_sha and previous['progressSha256'] == PROGRESS_SHA
                    and previous['probeId'] == NEW_PROBE, 'MANAGEMENT_REVIEW_INTENT_CHANGED')
            # Intent without success is ambiguous. Never re-send to the provider.
            preserve(previous['before'], before)
            result = {'status': 'accepted-reconciled', 'moderationPosts': 0}
        else:
            require(before['newState'] is None, 'MANAGEMENT_REVIEW_UNOWNED_PROOF')
            # Durable intent precedes even credential loading or container creation.
            C.write_new(path, canonical(intent), 0o400)
            api = C.inspect('container', state['resources']['container']['api'])
            require(api['Image'] == API_IMAGE and api['State']['Running']
                    and api['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID
                    and api['Config']['Labels'].get('io.ido.mobile-candidate-role') == 'api', 'MANAGEMENT_REVIEW_API_CHANGED')
            secret = C.credentials()
            frame = None
            try:
                frame = secret.frame('api')
                args = ['run', '--rm', '--interactive', '--network', 'container:' + api['Id'],
                    '--read-only', '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
                    '--memory', '512m', '--pids-limit', '128', '--log-driver', 'none',
                    '--label', 'io.ido.ai-maintenance-execution=' + ID,
                    '--label', 'io.ido.ai-maintenance-role=media-repair-startup-review',
                    '--mount', 'type=bind,source=' + str(folder / 'operations') + ',target=/candidate,readonly',
                    '--entrypoint', 'node', API_IMAGE, '--input-type=module', '--eval', node_source]
                result = json.loads(C.transient(args, API_IMAGE, frame, timeout=150, limit=16384))
            finally:
                if frame is not None:
                    frame[:] = b'\0' * len(frame)
                secret.close()
            require(result.get('status') == 'accepted' and result.get('moderationPosts') == 1
                    and result.get('modelCalls') == 0 and result.get('scopeHash') == before['scopeHash']
                    and result.get('acceptanceId') == before['acceptanceId'], 'MANAGEMENT_REVIEW_RESULT_INVALID')
        after = snapshot(op)
        baseline = json.loads(C.read(path, mode=0o400))['before']
        preserve(baseline, after)
        require(sha(canonical(op.progress.value)) == PROGRESS_SHA, 'MANAGEMENT_REVIEW_BASELINE_CHANGED')
        receipt = {'format': 'ido-media-repair-startup-review-v1', 'status': 'accepted', 'probeId': NEW_PROBE,
                   'before': baseline, 'after': after, 'sourceSha256': source_sha,
                   'moderationPostsTotal': 1, 'modelCalls': 0, 'serviceSwitches': 0,
                   'historicalReceiptsPreserved': True, 'budgetReset': False}
        C.write_new(DIRECTORY / 'receipt.json', canonical(receipt), 0o400)
        return receipt
    finally:
        if op.progress:
            op.progress.close()
