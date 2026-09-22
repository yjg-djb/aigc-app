"""Single probe egress process while the maintenance databases stay network=none.

This is called only by the verified maintenance owner. It never opens admission,
changes database state, decrypts a credential by itself or accepts arbitrary URLs.
"""
import copy
import hashlib
import json
from pathlib import Path

IMAGE = 'sha256:8191bb8a487a04271878e3fe59b374c2c5c3b206f9e5a4a013f269e619d27976'
DATA_ID = '201cd4a072739528953e02fdb8f06a20650dc28aff6f0918bc5eb1e81f2672de'
SCOPE = '3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528'
PNG_SHA = '079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847'
POLICY = 'ali-green-baseline-none-v1'


def require(ok):
    if ok is not True: raise ValueError('AI_ACTIVATION_REVIEW_DISPATCH_REFUSED')


def sha(raw): return hashlib.sha256(raw).hexdigest()


def validate_result(value):
    import re
    require(isinstance(value, dict) and set(value) == {'dataId', 'scopeHash', 'moderationPosts', 'decision', 'sha256', 'reviewId', 'policyVersion'})
    require(value['dataId'] == DATA_ID and value['scopeHash'] == SCOPE and value['sha256'] == PNG_SHA
            and value['policyVersion'] == POLICY and type(value['moderationPosts']) is int and value['moderationPosts'] == 1
            and value['decision'] in ('allow', 'review', 'block') and isinstance(value['reviewId'], str)
            and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._-]{0,127}', value['reviewId']) is not None)


def dispatch(common, folder, worker, worker_sha, png, intent, *, guard, assert_lease, reserved, credentials):
    """guard checks original lock/authorization/deadline/closed business/stopped
    writers. reserved reads the exact STARTED review and matching reservation from
    the owned maintenance DB, including intent and pinned input fingerprint.
    credentials returns a disposable bytearray containing only the two review keys.
    """
    C = common
    require(isinstance(intent, dict) and intent.get('dataId') == DATA_ID and intent.get('scopeHash') == SCOPE)
    expected = copy.deepcopy(intent)
    require(isinstance(worker, Path) and worker.is_absolute() and isinstance(png, Path) and png.is_absolute())
    require(',' not in str(worker) and ',' not in str(png))
    def check():
        assert_lease()
        require(guard() is True and reserved(copy.deepcopy(expected)) is True)
        C.directory(folder)
        require(sha(C.read(worker, mode=0o444)) == worker_sha)
        original = C.read(png, mode=0o444)
        require(len(original) == 1839859 and sha(original) == PNG_SHA and intent == expected)
        require(C.inspect('image', IMAGE)['Id'] == IMAGE)
    check()
    claim, receipt = folder/'activation-review-dispatch.json', folder/'activation-review-provider-result.json'
    record = dict(format='ido-ai-activation-review-dispatch-v1', intent=expected, image=IMAGE, workerSha256=worker_sha,
                  dataId=DATA_ID, scopeHash=SCOPE, inputSha256=PNG_SHA, maximumModerationPosts=1)
    if claim.exists() or claim.is_symlink():
        require(json.loads(C.read(claim, mode=0o400)) == record)
        # A provider process is never retried. Only a fully persisted result may be returned.
        saved = json.loads(C.read(receipt, mode=0o400))
        require(saved['dispatchSha256'] == sha(C.canonical(record)))
        validate_result(saved['result']);check();return saved['result']
    require(not receipt.exists() and not receipt.is_symlink())
    C.write_new(claim, C.canonical(record), 0o400)
    require(json.loads(C.read(claim, mode=0o400)) == record)
    check()
    secret = credentials()
    try:
        require(isinstance(secret, bytearray) and 0 < len(secret) <= 2048)
        frame = json.loads(secret)
        require(isinstance(frame, dict) and set(frame) == {'accessKeyId', 'secretAccessKey'})
        frame.clear()
        args = ['run','--rm','-i','--network','bridge','--user','1000:1000','--read-only','--cap-drop','ALL',
                '--security-opt','no-new-privileges','--memory','256m','--pids-limit','64','--log-driver','none',
                '--label','io.ido.ai-maintenance-execution='+C.ID,
                '--label','io.ido.ai-maintenance-role=activation-review',
                '--mount','type=bind,source='+str(worker)+',target=/candidate/review-worker.mjs,readonly',
                '--mount','type=bind,source='+str(png)+',target=/candidate/ai-digital-model-v1.png,readonly',
                '--entrypoint','node',IMAGE,'/candidate/review-worker.mjs']
        check()
        result = json.loads(C.transient(args, IMAGE, secret, timeout=60, limit=8192))
        validate_result(result)
        # Save the vendor reply even if the maintenance window ended during HTTP.
        # guard must be rechecked before this result can enable anything in the DB.
        assert_lease()
        require(json.loads(C.read(claim, mode=0o400)) == record)
        C.write_new(receipt, C.canonical(dict(dispatchSha256=sha(C.canonical(record)),result=result)), 0o400)
        check()
        return result
    finally:
        if isinstance(secret, bytearray): secret[:] = b'\0' * len(secret)
