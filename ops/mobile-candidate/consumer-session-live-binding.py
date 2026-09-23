"""Read-only binding to the installed September 23 candidate, never an old apply entry."""
import hashlib
import io
import json
from pathlib import Path
import tarfile
import types

CONTROL = Path('/home/ecs-user/designer-prestage-20260922-1e8f5f1fb/managed-system-models-20260923-v3/managed-models-control.py')
CONTROL_SHA = 'c40da83a49fd70eef84021882ef65e2b7c28c81631c5b39ff4493a1a267353e6'
RUNTIME = Path('/srv/ido-mobile-candidate-v1/managed-system-models-20260923-v3')


def require(value):
    if value is not True: raise ValueError('SESSION_LIVE_BINDING_REFUSED')


def open_binding():
    require(not CONTROL.is_symlink() and all(not p.is_symlink() for p in CONTROL.parents))
    raw = CONTROL.read_bytes()
    require(len(raw) == 27026 and hashlib.sha256(raw).hexdigest() == CONTROL_SHA)
    c = types.ModuleType('session_verified_controller'); c.__file__ = str(CONTROL)
    exec(compile(raw, str(CONTROL), 'exec'), c.__dict__)
    # Instantiate only its bound host. Never call its historical run/apply/check methods.
    parts = {}
    with tarfile.open(fileobj=io.BytesIO(c.read(c.PRESTAGE/'recovery-sources.tar.gz', c.DELIVERY['support'])), mode='r:gz') as archive:
        for member in archive:
            require(member.name in c.DELIVERY['sources'] and member.name not in parts and member.isfile()
                    and not member.linkname and not member.issparse() and member.size <= 65536)
            data = archive.extractfile(member).read(member.size+1)
            require(dict(bytes=len(data), sha256=c.sha(data)) == c.DELIVERY['sources'][member.name])
            parts[member.name] = data
    require(set(parts) == set(c.DELIVERY['sources']))
    def support(name): return c.module('session_'+name.replace('-', '_'), parts[name], c.PRESTAGE/name)
    derive = support('derive-managed-model-contract-repair.py')
    managed = support('managed-system-models-host.py')
    recovery = support('managed-model-contract-recovery.py')
    installer = c.module('session_installer', c.read(c.OLD_TOOLS/'designer-orders/maintenance-installation.py',
        dict(bytes=8605, sha256='f57344aeb7864f6a8176f870905755c364a3610bec6a9be8e331b668fe1bb6f3')), c.OLD_TOOLS/'designer-orders/maintenance-installation.py')
    config = c.module('session_installer_config', c.read(c.OLD_TOOLS/'management/ai-operations-installation.py',
        dict(bytes=1280, sha256='5a474979500f8c5e1dc5d36e56576a727969c757592f8470e00ae1c3c3b80f5c')), c.OLD_TOOLS/'management/ai-operations-installation.py')
    config.configure(installer); old = installer.verify(c.OLD_MANIFEST)
    def load(name):
        require(installer.verify(c.OLD_MANIFEST) == old)
        return c.module('session_verified_'+name.replace('/', '_'), old[name], c.OLD_TOOLS/name)
    entry = load('designer-orders/maintenance-host-entry.py')
    modules = dict(snapshot=load('management/ai-operations-snapshot.py'), owner=load('management/ai-operations-container-owner.py'))
    host = recovery.host_class(load('management/switch-management-login-runtime.py'), load('management/ai-operations-host.py'),
        managed, derive, c.DELIVERY)(entry, installer, c.OLD_MANIFEST, derive, modules)
    return host


POLICY_SQL = """BEGIN READ ONLY; SET LOCAL statement_timeout='5s';
SELECT json_build_object('realms',(SELECT json_agg(x ORDER BY name) FROM
 (SELECT name,sso_idle_timeout,sso_max_lifespan,access_token_lifespan,revoke_refresh_token,refresh_token_max_reuse
  FROM realm) x),'overrides',(SELECT count(*) FROM client_attributes a JOIN client c ON a.client_id=c.id
  JOIN realm r ON c.realm_id=r.id WHERE r.name='ido-candidate-34bcd68236c945dcaa6c181b1d505867'
  AND a.name IN ('client.session.idle.timeout','client.session.max.lifespan','access.token.lifespan')),
 'masterUsers',(SELECT count(*) FROM user_entity WHERE realm_id=(SELECT id FROM realm WHERE name='master')),
 'masterAdminClients',(SELECT count(*) FROM client WHERE enabled AND service_accounts_enabled
  AND realm_id=(SELECT id FROM realm WHERE name='master'))); ROLLBACK;"""


def preflight(host):
    host.lease(); host.verify_delivery(); host.verify_release_inputs()
    require(host.selected() == 'after' and host.binding.verify_effective_units('after') is True)
    opened = host.admission()
    require(host.health.verify_ready('after', opened) is True)
    require(host.db.verify_idle(host.reader.read()) is True)
    state = host.reader.read(); cid = state['resources']['container']['identity-db']
    value = json.loads(host.C.docker(['exec','-i',cid,'psql','-X','--no-password','-U','keycloak','-d','keycloak',
        '-qAt','-v','ON_ERROR_STOP=1'], POLICY_SQL.encode(), timeout=15, limit=16384))
    require(value['masterUsers'] == 0 and value['masterAdminClients'] == 0 and value['overrides'] == 0)
    expected = dict(name='ido-candidate-'+host.C.ID, sso_idle_timeout=300, sso_max_lifespan=600,
        access_token_lifespan=60, revoke_refresh_token=True, refresh_token_max_reuse=0)
    require(next(row for row in value['realms'] if row['name'] == expected['name']) == expected)
    return dict(status='session-policy-live-preflight-passed', runtime=str(RUNTIME),
        runtimeSha256=state['runtimeTemplateSha256'], manifestSha256=host.C.sha(host.C.read(RUNTIME/'ai-deployment-manifest.json')),
        identityVolume=state['resources']['volume']['identity-db'], admissionOpen=opened, policy=value,
        servicesStopped=0, databaseWrites=0, credentialsRead=False)
