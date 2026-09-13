"""Read-only HTTPS/asset/account-domain acceptance of the opened management runtime."""
import hashlib
import json
from pathlib import Path
import ssl
import types

CONTROL = Path('/srv/ido-mobile-candidate-v1/management-switch-20260913-v2/switch-management-runtime.py')
PIN = '546197ecc00b05110d8942b5a98b7799cffb50f887e007515b5d8ff8494b4d0d'


def run():
    descriptor = (CONTROL.parent / 'delivery.json').read_bytes()
    assert hashlib.sha256(descriptor).hexdigest() == PIN
    raw = CONTROL.read_bytes()
    assert json.loads(descriptor)['files'][CONTROL.name] == {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}
    m = types.ModuleType('management_acceptance_parent')
    m.__file__ = str(CONTROL)
    exec(compile(raw, str(CONTROL), 'exec'), m.__dict__)
    op = m.operator(PIN)
    try:
        op.acquire()
        op.check()
        assert op.progress.value['managementActivation']['stage'] == 'opened'
        assert op.C.module(op.after / 'runtime/linux-admission.py').verify()
        def get(path, limit=8 * 1024 * 1024):
            connection = op.old.LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
            try:
                connection.request('GET', path, headers={'Host': 'staging.fcztcx.com', 'Connection': 'close', 'Accept-Encoding': 'identity'})
                response = connection.getresponse()
                body = response.read(limit + 1)
                assert len(body) <= limit
                return response.status, dict(response.getheaders()), body
            finally:
                connection.close()
        web = json.loads(op.C.read(op.after / 'management-web/management-web-manifest.json'))
        checked = []
        for file in web['files']:
            if file['path'] == '.vite/manifest.json':
                continue
            status, headers, body = get('/manage/' + file['path'])
            assert status == 200 and len(body) == file['bytes'] and hashlib.sha256(body).hexdigest() == file['sha256']
            assert headers.get('x-content-type-options') == 'nosniff'
            checked.append(file['path'])
        pages = ['/manage', '/manage/store', '/manage/platform', '/manage/platform/users',
                 '/manage/platform/products', '/manage/platform/finance', '/manage/platform/orders']
        for path in pages:
            status, headers, body = get(path)
            assert status == 200 and b'<html' in body.lower()
        boundary = {}
        for path, expected in [('/mobile-candidate/app-api/api/account', 401),
            ('/mobile-candidate/app-api/api/admin/management-accounts', 401),
            ('/mobile-candidate/app-api/api/merchant/overview', 401),
            ('/mobile-candidate/auth/admin/', 404), ('/mobile-candidate/auth/realms/master/.well-known/openid-configuration', 404),
            ('/manage/.vite/manifest.json', 404), ('/manage/assets/missing.js', 404)]:
            status, _, _ = get(path)
            assert status == expected, 'PUBLIC_BOUNDARY_STATUS_CHANGED'
            boundary[path] = status
        status, _, raw = get('/mobile-candidate/app-api/api/health/ready')
        health = json.loads(raw)
        assert status == 200 and health['alipay']['workerReady'] and health['agentApp']['ok']
        accounts = op.database("SELECT json_build_object('managementAccounts',(SELECT count(*) FROM management_accounts),"
            "'consumerProfiles',(SELECT count(*) FROM profiles WHERE account_domain='consumer'),"
            "'managementProfiles',(SELECT count(*) FROM profiles WHERE account_domain<>'consumer'));" )
        assert accounts == {'managementAccounts': 0, 'consumerProfiles': 4, 'managementProfiles': 0}
        result = {'format': 'ido-management-live-acceptance-v1', 'runtime': str(op.after),
            'progressRevision': op.progress.value['revision'], 'progressSha256': op.C.sha(op.C.canonical(op.progress.value)),
            'schema': health['databaseSchemaVersion'], 'releaseSha': health['releaseSha'],
            'assetsVerified': len(checked), 'pagesVerified': pages, 'unauthenticatedBoundary': boundary,
            'identityDomains': accounts, 'alipayWorkerReady': True, 'agentAppReady': True,
            'databaseBackup': op.progress.value['managementActivation']['database'],
            'routing': op.progress.value['managementActivation']['routing'],
            'loginAcceptanceComplete': False, 'platformAdminCreated': False, 'newPaidCalls': 0}
        op.C.write_new(CONTROL.parent / 'live-acceptance.json', op.C.canonical(result))
        return result
    finally:
        if op.progress:
            op.progress.close()


if __name__ == '__main__':
    try:
        print(json.dumps(run()))
    except Exception:
        print('{"status":"management-live-acceptance-failed"}')
        raise SystemExit(1)
