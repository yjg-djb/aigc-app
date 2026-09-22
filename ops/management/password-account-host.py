"""Read-only binding for account maintenance on the deployed 0138 runtime.

The verified v3 loader is supplied by the caller. No apply mode, service dispatch,
credential decryption, database mutation or provider call is exposed here.
"""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

IDENTITY_SQL = """SELECT json_build_object(
 'identity',(SELECT json_build_array('ido-designer-maintenance-database-v1',
    c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c
    CROSS JOIN pg_database d WHERE d.datname=current_database()),
 'version',current_setting('server_version_num'),
 'masterUsers',(SELECT count(*) FROM user_entity WHERE realm_id=(SELECT id FROM realm WHERE name='master')),
 'masterAdminClients',(SELECT count(*) FROM client WHERE enabled AND service_accounts_enabled
    AND realm_id=(SELECT id FROM realm WHERE name='master')),
 'realms',(SELECT json_agg(x ORDER BY name) FROM (SELECT r.name,count(u.id) AS users
    FROM realm r LEFT JOIN user_entity u ON u.realm_id=r.id WHERE r.name IN
    ('ido-candidate-34bcd68236c945dcaa6c181b1d505867','ido-store','ido-platform') GROUP BY r.name) x));"""


def require(value):
    if value is not True:
        raise ValueError('PASSWORD_ACCOUNT_HOST_REFUSED')


def check(entry, verifier, manifest):
    ctx, loaded, sources = entry.context(verifier, manifest)
    C, F = ctx['common'], loaded['flow']
    C.target()
    original = C.read(C.PRIVATE / 'progress.json', mode=0o600)
    initial = json.loads(original)
    require(initial['revision'] == 237)
    progress = C.Progress(initial['manifestSha256'])
    try:
        lease = F.S.RuntimeStopGuard(ctx, progress).assert_lease
        transition = loaded['transition-worker']
        reader = transition.state_reader({name:C.read(path) for name,(path,_) in transition.PINS.items()})
        state = reader.read()
        binding = loaded['runtime-binding'].RuntimeBinding(C)
        require(binding.verify_image_delivery(F.U.AFTER, F.U.MANIFEST, F.U.IMAGE) is True)
        require(state['runtimeTemplateSha256'] == loaded['runtime-binding'].TEMPLATE
                and state['status'] == 'ready' and state['pending'] is None)
        gate_path = Path(F.U.AFTER) / 'runtime/linux-admission.py'
        gate = entry.module('account_preflight_gate', C.read(gate_path), gate_path)
        opened = gate.verify()
        require(type(opened) is bool)

        def guard():
            require(lease() is True and C.read(progress.path, mode=0o600) == original)
            require(reader.read() == state and gate.verify() is opened)
            require(binding.verify_effective_units('after') is True)
            require(all(item.verify() is False for item in ctx['gates'].values()))
            return True

        guard()
        runtime = binding.candidate()
        runtime['state'] = reader.states['after']
        health = ctx['modules']['health'].RuntimeHealth(C, binding, {'after':runtime}, reader.read, gate.verify)
        require(health.verify_ready('after', opened) is True)
        observer = SimpleNamespace(C=C, reader=reader, state=reader.read)
        db = binding.successor_database(observer, guard, entry.IDENTITIES['databaseIdentity'])
        require(db.readback()['state'] == 'target')
        # Reuse the original fixed AI/payment/refund work predicates without a new SQL variant.
        db.allowed[db.verify_idle.__globals__['IDLE_SQL']] = 'json'
        require(db.verify_idle(state) is True)
        identity_id = state['resources']['container']['identity-db']
        before = C.inspect('container', identity_id)
        require(before['Id'] == identity_id and before['State']['Running'] is True
            and before['Image'] == runtime['template']['compose']['services']['identity-db']['image']
            and before['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == C.ID
            and before['Config']['Labels'].get('io.ido.mobile-candidate-role') == 'identity-db')
        raw = C.docker(['exec','-i',identity_id,'psql','-X','--no-password','-U','keycloak','-d','keycloak',
                        '-qAt','-v','ON_ERROR_STOP=1'],
                       ("BEGIN READ ONLY; SET LOCAL statement_timeout='8s'; " + IDENTITY_SQL + ' ROLLBACK;').encode(),
                       timeout=15, limit=16384)
        identity = json.loads(raw)
        digest = hashlib.sha256(json.dumps(identity['identity'], separators=(',', ':')).encode()).hexdigest()
        require(digest == entry.IDENTITIES['identityDatabaseIdentity'] and identity['version'] == '160015')
        require(identity['masterUsers'] == 0 and identity['masterAdminClients'] == 0)
        require({row['name'] for row in identity['realms']} == {'ido-candidate-' + C.ID,'ido-store','ido-platform'})
        after = C.inspect('container', identity_id)
        require(all(before[key] == after[key] for key in ('Id','Image','RestartCount'))
                and before['State']['StartedAt'] == after['State']['StartedAt'] and after['State']['Running'] is True)
        guard()
        require(verifier.verify(manifest) == sources)
        return {'status':'password-account-host-preflight-passed','schema':'0138_designer_order_intents',
                'progressRevision':237,'admissionOpened':opened,'runtimeHealthy':True,'workIdle':True,
                'identityDatabaseVerified':True,'temporaryAdminRequired':True,
                'identityRealmCounts':identity['realms'], 'servicesStopped':0,'accountsCreated':0,
                'databaseWrites':0,'passwordsDecrypted':0,'maintenanceExecuted':False}
    finally:
        progress.close()
