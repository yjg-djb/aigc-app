"""Store sign-in without a one-time code: three settings in the live login service's store realm (identity-db).

The store client stops requiring level-2 authentication (minimum and default ACR 1), new store accounts are no longer
asked to bind a one-time-code app (CONFIGURE_TOTP not a default action), and store accounts still waiting to bind one
are released (their pending CONFIGURE_TOTP is removed; any other pending action, such as UPDATE_PASSWORD, stays).
The platform realm is never touched and must still require level 2.

Runs while admission is closed and before the services stop: an encrypted dump of the login-service database is taken
and restored into a network-less container first, then one transaction applies the change. Keycloak reads the new
settings when the switch restarts it. Idempotent: an already-applied realm reports zero changes. A failed switch keeps
the change; the previous runtime still works with it (its store login asks for level 2, which the realm still offers).
"""
import hashlib
import json
import os
import re
import uuid

ID = '34bcd68236c945dcaa6c181b1d505867'
CONTAINER = 'ido-mobile-candidate-v1-' + ID + '-identity-db'
B = None            # management/backup-rehearsal.py, loaded by the sealed entry.
FINGERPRINT = None  # database.py fingerprint(), shared with the app backup.
APPLY = None        # store-sign-in.sql, loaded by the sealed entry.
STATE = """SELECT json_build_object(
  'minimumAcr',(SELECT a.value FROM client_attributes a JOIN client c ON c.id=a.client_id JOIN realm r ON r.id=c.realm_id WHERE r.name='ido-store' AND c.client_id='ido-store' AND a.name='minimum.acr.value'),
  'defaultAcr',(SELECT a.value FROM client_attributes a JOIN client c ON c.id=a.client_id JOIN realm r ON r.id=c.realm_id WHERE r.name='ido-store' AND c.client_id='ido-store' AND a.name='default.acr.values'),
  'totpDefault',(SELECT p.default_action FROM required_action_provider p JOIN realm r ON r.id=p.realm_id WHERE r.name='ido-store' AND p.alias='CONFIGURE_TOTP'),
  'pendingTotp',(SELECT count(*) FROM user_required_action ura JOIN user_entity u ON u.id=ura.user_id JOIN realm r ON r.id=u.realm_id WHERE r.name='ido-store' AND ura.required_action='CONFIGURE_TOTP'),
  'platformMinimumAcr',(SELECT min(a.value) FROM client_attributes a JOIN client c ON c.id=a.client_id JOIN realm r ON r.id=c.realm_id WHERE r.name='ido-platform' AND a.name='minimum.acr.value'));
"""
APPLIED = dict(minimumAcr='1', defaultAcr='1', totpDefault=False, pendingTotp=0, platformMinimumAcr='2')


def require(ok, code='STORE_SIGN_IN_REFUSED'):
    if ok is not True: raise ValueError(code)


def container(host):
    """The running identity-db of this deployment, on the exact reviewed postgres image."""
    info = json.loads(host.C.docker(['container', 'inspect', CONTAINER], limit=262144))
    require(type(info) is list and len(info) == 1, 'STORE_SIGN_IN_CONTAINER')
    info = info[0]
    require(info['Name'] == '/' + CONTAINER and info['Image'] == B.SOURCES['identity'][3] and info['State']['Running'] is True
            and info['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID, 'STORE_SIGN_IN_CONTAINER')
    return info['Id']


def psql(host, cid, sql, timeout=60):
    return host.C.docker(['exec', '-i', cid, 'psql', '-X', '--no-password', '-U', 'keycloak', '-d', 'keycloak', '-qAt', '-v', 'ON_ERROR_STOP=1'],
                         sql, timeout=timeout, limit=65536).decode()


def read(host, cid):
    value = json.loads(psql(host, cid, STATE.encode()).strip().splitlines()[-1])
    require(type(value) is dict and set(value) == set(APPLIED), 'STORE_SIGN_IN_STATE')
    require(value['minimumAcr'] in ('1', '2') and value['defaultAcr'] in ('1', '2') and type(value['totpDefault']) is bool
            and type(value['pendingTotp']) is int and value['pendingTotp'] >= 0, 'STORE_SIGN_IN_STATE')
    # The platform console keeps its one-time code; never proceed if that is not what the realm says.
    require(value['platformMinimumAcr'] == '2', 'STORE_SIGN_IN_PLATFORM_CHANGED')
    return value


def preflight(host):
    """Read-only: the store realm is in its previous or already-applied state; the platform realm requires level 2."""
    value = read(host, container(host))
    previous = value['minimumAcr'] == '2' and value['defaultAcr'] == '2' and value['totpDefault'] is True
    require(previous or {k: value[k] for k in ('minimumAcr', 'defaultAcr', 'totpDefault')} == {'minimumAcr': '1', 'defaultAcr': '1', 'totpDefault': False},
            'STORE_SIGN_IN_UNEXPECTED_STATE')
    return dict(value, alreadyApplied=not previous)


def backup(host, cid):
    """Encrypted dump of the login-service database, restored once into a network-less container and compared."""
    run = uuid.uuid4().hex; folder = host.folder/'identity-backup'; folder.mkdir(mode=0o700)
    host.C.fsync_directory(host.folder)
    key = os.urandom(32)
    aad = host.C.canonical(dict(format='ido-store-sign-in-backup-v1', deployment=ID, run=run, scope=host.intent['scope']))
    sealed_key = B.command(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host', '--name=store-sign-in-backup-key', '-', '-'], key, limit=16384)
    host.C.write_new(folder/'key.credential', sealed_key, 0o400)
    recovered = B.command(['/usr/bin/systemd-creds', 'decrypt', '--name=store-sign-in-backup-key', '-', '-'], host.C.read(folder/'key.credential', mode=0o400), limit=64)
    require(recovered == key, 'STORE_SIGN_IN_BACKUP_KEY_UNCONFIRMED')
    with B.Snapshot(cid, 'keycloak', 'keycloak') as snapshot:
        size = int(snapshot.query('SELECT pg_database_size(current_database());'))
        require(0 < size <= B.LIMIT, 'STORE_SIGN_IN_BACKUP_SIZE')
        exported = snapshot.query('SELECT pg_export_snapshot();')
        require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', exported) is not None, 'STORE_SIGN_IN_BACKUP_SNAPSHOT')
        before = FINGERPRINT(snapshot)
        dump = B.command(B.DOCKER+['exec', cid, 'pg_dump', '--no-password', '-U', 'keycloak', '-d', 'keycloak', '--format=custom', '--snapshot='+exported])
    envelope = B.encrypt(dump, key, aad); del dump
    host.C.write_new(folder/'identity.dump.aesgcm', envelope, 0o400)
    host.C.write_new(folder/'scope.json', aad, 0o400)
    restored = B.restore(host.C.read(folder/'identity.dump.aesgcm', B.LIMIT+28, mode=0o400), recovered, aad, 'identity', run, folder)
    require(not B.command(B.DOCKER+['container', 'ls', '-aq', '--filter', 'name=^/ido-management-restore-'+run+'-identity$'], limit=4096).strip(), 'STORE_SIGN_IN_RESTORE_CLEANUP')
    # Sign-ins keep writing sessions to this database, so the dump is compared with its own snapshot, not with later rows.
    require(before == restored, 'STORE_SIGN_IN_RESTORE_MISMATCH')
    return dict(file='identity-backup/identity.dump.aesgcm', sha256=hashlib.sha256(envelope).hexdigest(), bytes=len(envelope),
                sourceFingerprint=hashlib.sha256(host.C.canonical(before)).hexdigest(), restoreRehearsed=True, encrypted=True, automaticRestore=False)


def apply(host):
    """Backup and rehearsal first; then the one bound transaction on the live store realm while admission is closed."""
    host.guard(); cid = container(host); previous = preflight(host)
    proof = backup(host, cid)
    host.guard()
    host.record('store-sign-in-claim', dict(retry=False, previous=previous, sqlSha256=hashlib.sha256(APPLY).hexdigest(), backup=proof))
    # The bound transaction, then the same read-back as preflight (a fresh statement sees the committed rows).
    lines = [line for line in psql(host, cid, APPLY + STATE.encode()).strip().splitlines() if line.startswith('{')]
    require(len(lines) == 2, 'STORE_SIGN_IN_UNCONFIRMED')
    changed, after = json.loads(lines[0]), json.loads(lines[1])
    require(set(changed) == {'acrUpdated', 'defaultActionUpdated', 'pendingCleared'} and all(type(v) is int and v >= 0 for v in changed.values())
            and changed['acrUpdated'] <= 2 and changed['defaultActionUpdated'] <= 1, 'STORE_SIGN_IN_UNCONFIRMED')
    require(after == APPLIED and read(host, cid) == APPLIED, 'STORE_SIGN_IN_NOT_APPLIED')
    result = dict(changed=changed, after=after, previous=previous, backup=proof['file'], platformUnchanged=True, keptOnRuntimeRollback=True)
    host.record('store-sign-in-applied', result)
    return result
