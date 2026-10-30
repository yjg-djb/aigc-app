"""creation-review-18 switch steps for the in-app sign-in.

preflight (read-only, also run by the separate preflight unit): nginx sets X-Real-IP from $remote_addr in the
/mobile-candidate/ location; the two server-only files exist (uid 1000, 0400), have the reviewed shape and agree;
the mobile_auth schema is absent or exactly the reviewed catalog. Nothing secret is returned or recorded.
prepare (admission closed, after the app backup, before the stop): an encrypted, restore-rehearsed backup of the
login-service database (identity.py from creation-review-17), then the mobile_auth schema in one transaction.
verify (new runtime started, before opening): the plugin reconciled the realm (read back from its database).
route_health (right after opening, as every other new API route's probe): /api/mobile-auth/availability answers with
SMS on. While admission is closed the edge passes only /api/health and /api/health/ready (the 2026-10-30 v2 attempt
probed earlier, got 503 and was safely restored).
A failed switch keeps the schema and the realm settings; the previous runtime ignores both.
"""
import json
import os
import stat
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
REALM = 'ido-candidate-' + ID
SECRETS = Path('/etc/ido-mobile-native-auth/20261029-v1')
API_KEYS = {'gatewayClientId', 'gatewaySecret', 'mobileClientId', 'accountsClientId', 'accountsSecret', 'quotaSecret', 'policy', 'sms'}
POLICY = dict(version='2026-10-29', termsUrl='https://www.fcztcx.com/terms.html', privacyUrl='https://www.fcztcx.com/privacy.html')
TEMPLATE = 'SMS_339107724'
NGINX = None     # nginx-real-ip.py, loaded by the sealed entry (its configuration() and plan()).
IDENTITY = None  # creation-review-17 identity.py: container(), psql(), backup(); its B and FINGERPRINT set by the entry.
DB = None        # database.py: query() and execute().
INSTALL = None   # mobile-auth-install.sql (bytes)
CATALOG = None   # mobile-auth-catalog.sql (text)
EXPECTED = None  # mobile-auth-catalog.json
PRESENT = "SELECT json_build_object('count',count(*)) FROM pg_namespace WHERE nspname='mobile_auth';"
REALM_STATE = """SELECT json_build_object(
  'enabled',(SELECT value FROM realm_attribute WHERE realm_id=r.id AND name='ido.native.enabled'),
  'gateway',(SELECT json_build_object('public',c.public_client,'standard',c.standard_flow_enabled,'direct',c.direct_access_grants_enabled,
     'sms',(SELECT value FROM client_attributes WHERE client_id=c.id AND name='ido.native.sms-gateway'))
     FROM client c WHERE c.realm_id=r.id AND c.client_id='ido-native-gateway'),
  'accounts',(SELECT json_build_object('public',c.public_client,'serviceAccount',c.service_accounts_enabled,'fullScope',c.full_scope_allowed)
     FROM client c WHERE c.realm_id=r.id AND c.client_id='ido-native-accounts'),
  'mobile',(SELECT json_object_agg(a.name,a.value ORDER BY a.name) FROM client_attributes a JOIN client c ON c.id=a.client_id
     WHERE c.realm_id=r.id AND c.client_id='ido-mobile' AND a.name LIKE 'ido.native.%'),
  'flows',(SELECT json_agg(alias ORDER BY alias) FROM authentication_flow WHERE realm_id=r.id AND top_level AND alias LIKE 'ido native %'))
FROM realm r WHERE r.name='""" + REALM + """';
"""
REALM_EXPECTED = dict(enabled='true', gateway=dict(public=False, standard=False, direct=False, sms='true'),
    accounts=dict(public=False, serviceAccount=True, fullScope=False),
    mobile={'ido.native.flow': 'ido native password', 'ido.native.redirect-uri': 'fcztcx://oauth/callback', 'ido.native.sms-flow': 'ido native sms'},
    flows=['ido native password', 'ido native sms'])


def require(ok, code='NATIVE_AUTH_REFUSED'):
    if ok is not True: raise ValueError(code)


def read_secret(name):
    """Owner/mode/shape only. The bytes stay in this process and are dropped by the caller."""
    path = SECRETS / name
    meta = os.lstat(path)
    require(stat.S_ISREG(meta.st_mode) and (meta.st_uid, meta.st_gid) == (1000, 1000) and stat.S_IMODE(meta.st_mode) == 0o400
            and 0 < meta.st_size <= 16384, 'NATIVE_AUTH_SECRET_FILE_INVALID')
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try: raw = os.read(descriptor, 16385)
    finally: os.close(descriptor)
    try: value = json.loads(raw)
    except ValueError: raise ValueError('NATIVE_AUTH_SECRET_FILE_INVALID') from None
    require(isinstance(value, dict), 'NATIVE_AUTH_SECRET_FILE_INVALID')
    return value


def secrets_ready():
    meta = os.lstat(SECRETS)
    require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) & 0o022 == 0, 'NATIVE_AUTH_SECRET_DIRECTORY_INVALID')
    require(sorted(os.listdir(SECRETS)) == ['api.json', 'identity.json'], 'NATIVE_AUTH_SECRET_DIRECTORY_INVALID')
    api, identity = read_secret('api.json'), read_secret('identity.json')
    try:
        require(set(api) == API_KEYS and set(identity) == {'gatewaySecret', 'accountsSecret'}
                and (api['gatewayClientId'], api['mobileClientId'], api['accountsClientId']) == ('ido-native-gateway', 'ido-mobile', 'ido-native-accounts')
                and api['gatewaySecret'] == identity['gatewaySecret'] and api['accountsSecret'] == identity['accountsSecret']
                and api['gatewaySecret'] != api['accountsSecret'] and api['policy'] == POLICY
                and isinstance(api['sms'], dict) and api['sms'].get('templateCode') == TEMPLATE, 'NATIVE_AUTH_SECRETS_MISMATCH')
    finally:
        api.clear(); identity.clear()
    return True


def nginx_ready():
    try:
        plans = [NGINX.plan(text) for text in NGINX.configuration().values()]
    except SystemExit:
        raise ValueError('NATIVE_AUTH_NGINX_UNEXPECTED') from None
    require([p for p in plans if p is not None] == ['present'], 'NATIVE_AUTH_NGINX_REAL_IP_REQUIRED')
    return True


def schema_status(host):
    value = DB.query(host, PRESENT)
    require(value in ({'count': 0}, {'count': 1}), 'NATIVE_AUTH_SCHEMA_STATE')
    if value['count'] == 1: require(DB.query(host, CATALOG) == EXPECTED, 'NATIVE_AUTH_SCHEMA_CHANGED')
    return value['count'] == 1


def host_preflight():
    """The checks that need no database: nginx and the two server-only files."""
    require(nginx_ready() and secrets_ready(), 'NATIVE_AUTH_PREFLIGHT')
    return dict(nginxRealIp=True, serverConfigurationReady=True)


def preflight(host):
    return dict(host_preflight(), mobileAuthInstalled=schema_status(host))


def prepare(host):
    host.guard(); before = preflight(host)
    proof = IDENTITY.backup(host, IDENTITY.container(host))
    host.record('native-auth-identity-backup', proof)
    if not before['mobileAuthInstalled']:
        host.guard(); host.live_database(); bound = host.db.binding(host.reader.read())
        host.record('mobile-auth-install-claim', dict(retry=False, sqlSha256=__import__('hashlib').sha256(INSTALL).hexdigest()))
        # psql's output arrives as bytes (as database.py's VH_RESULT); comparing with str failed the 2026-10-30 v1 switch safely.
        require(DB.execute(host.C, bound[0], INSTALL).strip() == b'mobile-auth-installed', 'NATIVE_AUTH_SCHEMA_UNCONFIRMED')
        require(host.db.binding(host.reader.read()) == bound, 'MAINLINE_DATABASE_CHANGED')
    require(schema_status(host) is True, 'NATIVE_AUTH_SCHEMA_REQUIRED')
    result = dict(identityBackup=proof['file'], mobileAuthInstalled=True, installedNow=not before['mobileAuthInstalled'], migrationLedgerChanged=False)
    host.record('mobile-auth-verified', result)
    return result


def verify(host):
    cid = IDENTITY.container(host)
    lines = [line for line in IDENTITY.psql(host, cid, REALM_STATE.encode()).strip().splitlines() if line.startswith('{')]
    require(len(lines) == 1 and json.loads(lines[0]) == REALM_EXPECTED, 'NATIVE_AUTH_REALM_NOT_RECONCILED')
    return dict(realmReconciled=True)


def route_health(host):
    status, raw = host.https('GET', '/api/mobile-auth/availability', limit=4096)
    require(status == 200, 'NATIVE_AUTH_ROUTE_NOT_LIVE')
    require(json.loads(raw) == dict(password=True, sms=True, policy=POLICY), 'NATIVE_AUTH_AVAILABILITY_CHANGED')
    return dict(availability='sms')
