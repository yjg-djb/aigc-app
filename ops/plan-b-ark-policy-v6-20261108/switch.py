"""Plan B (2026-11-08): the display Agent moves from Ark policy v3 to v6 so wearable display and vehicle film become
available. review33 v6 (live since 2026-11-08, recovery attempt 5) -> review33 v7 = v6 with exactly two Agent variables:
    DIRECT_ARK_POLICY_VERSION = "6"           (absent in v6: the engine default 3)
    DIRECT_ARK_ALLOWANCE_ID   = NEW_ALLOWANCE (provisioned for the v6 digest by the transaction)
Same API image (17a8c19a), same Agent image (d614d73b), same schema 0148, no migration, no mobile build.

It embeds the exact sealed recovery-v5 controller (which embeds Codex's v2 controller) and reuses their derivation, Host,
health, unit selection, state worker, backup with restore rehearsal, schema verifier, native checks and retention.

Actions:
  preflight-plan-b         stage review33 v7 (new inert directory) if absent and run every read-only check: v6 live and
                           healthy as recorded, recovery-v5 complete and owning the retention timer, the v3/v6 digests and
                           the plan digest computed by the engine inside the exact Agent image (offline), the live allowance
                           and bindings, the Agent reporting both capabilities unavailable. No unit, gate, state, database
                           or service change.
  switch-plan-b            the same checks, then one intent: close admission, require idle, encrypted backup whose
                           isolated restore rehearses the transaction and its reverse on the copy, stop, one transaction in
                           a network-less database container on the volume, select v7, start once, require the Agent to
                           report both capabilities available, hand the retention timer to this controller, run Codex's
                           reopen checks, open admission.
                           On failure: before the transaction, v6 again (one restart). After it, while no model call used
                           the new allowance: the reverse transaction, then v6 again. Otherwise closed, stopped,
                           recovery-required (no retry, no database restore).
  prune-creation-review33  the daily retention job after the switch (Codex's maintain() on review33 v7).
"""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import types

# Sealed by prepare-switch.py (never edited by hand).
RECOVERY_ENTRY = None
TRANSITION_ENTRY = None
TRANSITION_SHA = None
V7 = None
PLAN_SHA = None
SOURCE_COMMIT = None

RECOVERY_SCRIPT_SHA = '3bbd67e0b59b18cdbbacd7fd3c7d4b3ea9aa705c230fa6a69090a11f6d303936'
ID = '34bcd68236c945dcaa6c181b1d505867'
DATABASE = 'ido_mobile_candidate_' + ID
FOLDER = 'creation-review33-plan-b-20261109-v2'
EARLIER = ('creation-review33-plan-b-20261108-v1',)   # attempt 1: refused in backup-and-rehearsal (restore lacked the 0148 role), v6 reopened
RECOVERY_FOLDER = 'creation-review33-recovery-20261107-v5'
V6_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v6'
V7_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261108-v7'
V6 = dict(manifest='c6e71c593c9de1f49664155a99b63817bd249c913657944152ff13ea86c20d47',
          template='89c7bfa1e52a4736db9ab074a811969ce2cdd6394243d91fcd874c3937677d13')
SCHEMA_HEAD = '0148_display_payload_erasure_candidate'
OLD_ALLOWANCE = 'ai-staging-20260911-mobile-34bcd682'
NEW_ALLOWANCE = 'ai-staging-20261108-v6-34bcd682'
OLD_POLICY = 'b9d045b128adb358b828040950b73d06d2fd894fae899caf86e663ab8e54ee42'   # recorded live v3 digest
NEW_POLICY = '4dff895bf24c4298ce7c41f67b4d702bbbbe8a511957b175ea76875d4c73381d'   # engine v6 digest of the live configuration
IMAGE_LIMIT, VISION_LIMIT, EXPIRES_AT = 500, 2000, '2027-11-08T00:00:00.000Z'      # nominal: continuous mode enforces the platform's monthly caps
TARGET = dict(hostname='app-db', port=5432, database=DATABASE, role='postgres', schema_name='public')   # agent-start.py DATABASE_URL
AGENT_V6 = dict(DIRECT_ARK_POLICY_VERSION=None, DIRECT_ARK_ALLOWANCE_ID=OLD_ALLOWANCE)
AGENT_V7 = dict(DIRECT_ARK_POLICY_VERSION='6', DIRECT_ARK_ALLOWANCE_ID=NEW_ALLOWANCE)
ACTIONS = ('preflight-plan-b', 'switch-plan-b', 'prune-creation-review33')
ANCHOR = b"prior_pin=sha(files[name]);files[name]=canonical(template)"

POLICY_PROGRAM = r"""import json,sys,typing
sys.path.insert(0,'/app')
from app.models.allowance_plan import parse_manifest,prepare_allowance
from app.config.settings import Settings
old=parse_manifest(sys.argv[1].encode());new=prepare_allowance(parse_manifest(sys.argv[2].encode()))
versions=sorted(typing.get_args(Settings.model_fields['direct_ark_policy_version'].annotation))
print(json.dumps(dict(oldPolicy=old.policy_sha256,newPolicy=new['policy_sha256'],planSha256=new['plan_sha256'],manifest=new['manifest'],
    canProvision=new['can_provision_new'],settingsVersions=versions,environmentVersion=Settings.explicit_policy_version('6')),sort_keys=True))
"""
CAPABILITY_PROGRAM = r"""import json,urllib.request
out={}
for name in ('wearable-display','vehicle-catalog-film'):
    with urllib.request.urlopen('http://127.0.0.1:8000/api/v1/mobile-contract/'+name,timeout=10) as r:out[name]=json.loads(r.read(4096))
print(json.dumps(out,sort_keys=True))
"""
# Roles the dump names (OWNER TO / GRANT). Codex's restore fixture has only its superuser; 0148 added
# ido_display_source_eraser_v1 (owner of erase_display_payloads_v1), so pg_restore --exit-on-error stopped (BrokenPipeError).
ROLES_SQL = ("SELECT json_build_object('roles',(SELECT coalesce(json_agg(rolname ORDER BY rolname),'[]'::json) FROM pg_roles "
             "WHERE rolname !~ '^pg_' AND rolname <> current_user));")
RESTORE_ANCHOR = b"        command(DOCKER + ['exec', '-i', name, 'pg_restore', '--no-password', '--exit-on-error',"
RESTORE_ROLES = rb"""        for role in PLAN_B_ROLES:   # plan B: the source's roles, before pg_restore (fixture has only its superuser)
            command(DOCKER + ['exec', '-i', name, 'psql', '-X', '--no-password', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', user, '-d', database],
                    ('CREATE ROLE "' + role + '" NOLOGIN;\n').encode(), limit=4096)
"""

AI_STATE_SQL = ("SELECT json_build_object("
    "'schemaHead',(SELECT max(id) FROM public.app_schema_migrations),"
    "'previousAllowance',(SELECT json_build_object('policy',policy_sha256,'revoked',revoked) FROM public.agent_model_allowances WHERE id='" + OLD_ALLOWANCE + "'),"
    "'newAllowance',(SELECT json_build_object('policy',policy_sha256,'revoked',revoked) FROM public.agent_model_allowances WHERE id='" + NEW_ALLOWANCE + "'),"
    "'bindings',(SELECT json_object_agg(capability,json_build_object('scope',scope,'policy',policy_sha256) ORDER BY capability) FROM ai_operations.bindings WHERE capability IN('image','vision')),"
    "'newAllowanceCalls',(SELECT count(*) FROM public.agent_model_invocations WHERE allowance_id='" + NEW_ALLOWANCE + "')+(SELECT count(*) FROM ai_operations.calls WHERE scope='" + NEW_ALLOWANCE + "'),"
    "'activeUnresolvedCalls',(SELECT count(*) FROM public.agent_model_invocations i WHERE i.receipt IS NULL AND NOT EXISTS("
    "SELECT 1 FROM public.agent_runtime_tasks t WHERE t.id=i.task_id AND t.status IN('completed','failed'))),"
    "'endedUnresolvedCalls',(SELECT count(*) FROM public.agent_model_invocations i WHERE i.receipt IS NULL AND EXISTS("
    "SELECT 1 FROM public.agent_runtime_tasks t WHERE t.id=i.task_id AND t.status IN('completed','failed'))),"
    "'activeJobs',(SELECT count(*) FROM public.ai_generation_jobs WHERE status IN('queued','processing','cancel_requested')),"
    "'operationsEnabled',(SELECT enabled FROM ai_operations.settings),"
    "'provisions',to_regclass('public.agent_model_allowance_provisions') IS NOT NULL);")


def require(ok, code='PLAN_B_REFUSED'):
    if ok is not True: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def canonical(value):
    """app.models.invocations.canonical: the engine's digest input."""
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def code(error):
    value = str(error)
    return value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__


def load(name, raw, path):
    result = types.ModuleType(name); result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result


def unpack(entry, expected, failure):
    raw = gzip.decompress(base64.b85decode(entry))
    require(sha(raw) == expected, failure)
    return raw


def capabilities(available):
    return {'vehicle-catalog-film': dict(available=available, version='vehicle_catalog_film_v1'),
            'wearable-display': dict(available=available, version='wearable_display_v1')}


def ai_state(committed, provisions, ended=0):
    """ended: unresolved calls of completed/failed tasks (immutable, can never resume; 4 live on 2026-11-08), fixed at
    the first read and required unchanged."""
    pair = (lambda: dict(scope=NEW_ALLOWANCE, policy=NEW_POLICY)) if committed else (lambda: dict(scope=OLD_ALLOWANCE, policy=OLD_POLICY))
    return dict(schemaHead=SCHEMA_HEAD, previousAllowance=dict(policy=OLD_POLICY, revoked=False),
                newAllowance=dict(policy=NEW_POLICY, revoked=False) if committed else None, bindings=dict(image=pair(), vision=pair()),
                newAllowanceCalls=0, activeUnresolvedCalls=0, endedUnresolvedCalls=ended, activeJobs=0, operationsEnabled=True, provisions=provisions)


def forward_result(provisions):
    return dict(status='plan-b-policy-transition-committed', allowance=NEW_ALLOWANCE, policySha256=NEW_POLICY,
                reboundCapabilities=['image', 'vision'], previousAllowanceKept=True, provisionRecorded=provisions)


REVERSE_RESULT = dict(status='plan-b-policy-transition-reverted', allowance=OLD_ALLOWANCE, policySha256=OLD_POLICY,
                      reboundCapabilities=['image', 'vision'])


def ark_configuration(environment):
    """The public Ark configuration the live Agent runs with (pydantic-settings parses the JSON lists)."""
    return dict(image_model=environment['DIRECT_ARK_IMAGE_MODEL'], vision_model=environment['DIRECT_ARK_VISION_MODEL'],
                reference_origins=json.loads(environment['DIRECT_ARK_REFERENCE_ORIGINS']),
                image_origins=json.loads(environment['IMAGE_CAPTURE_ALLOWED_ORIGINS']),
                vision_max_output_tokens=int(environment['DIRECT_ARK_VISION_MAX_OUTPUT_TOKENS']))


def allowance_manifest(version, allowance_id, configuration):
    """allowance_cli's manifest. Only the configuration and version enter the policy digest."""
    return dict(version=version, deployment_ref='creation-review33', authorization_ref='user-2026-11-08-plan-b', allowance_id=allowance_id,
                target=TARGET, configuration=configuration, image_limit=IMAGE_LIMIT, vision_limit=VISION_LIMIT, expires_at=EXPIRES_AT)


def agent_environment(old_environment):
    """The derivation step: the only runtime change. v6 must carry exactly the recorded Agent values."""
    require({k: old_environment.get(k) for k in AGENT_V6} == AGENT_V6 and old_environment.get('DIRECT_ARK_ENABLED') == 'true'
            and old_environment.get('AI_OPERATIONS_ENABLED') == 'true', 'PLAN_B_AGENT_ENVIRONMENT_CHANGED')
    return {**old_environment, **AGENT_V7}


def derive_v7(R, U, files, D1):
    """Recovery's derive_variant for v7 (the v6 API image), with the Agent environment step inserted after Codex's
    UNIFIED_UNEXPECTED_TEMPLATE_CHANGE check and before the template is pinned into linux-runtime.py and the manifest."""
    receipt = R.HOTFIX_RECEIPT
    source = R.replace_once(files['derive-unified.py'], ("AFTER='" + R.V1_ROOT + "'").encode(), ("AFTER='" + V7_ROOT + "'").encode())
    source = R.replace_once(source, ("IMAGE_SOURCE='" + D1.IMAGE_SOURCE + "'").encode(), ("IMAGE_SOURCE='" + receipt['sourceCommit'] + "'").encode())
    source = R.replace_once(source, b"files[prefix+'designer-deployment-contract.json']=canonical(contract)",
                            b"files[prefix+'designer-deployment-contract.json']=json.dumps(contract,separators=(',',':')).encode()")
    anchor = b"files[prefix+'designer-bind-resources.mjs']=replace(files[prefix+'designer-bind-resources.mjs'],b'designer-orders-0138',b'display-products-0148')"
    source = R.replace_once(source, anchor, anchor + b"\n    files[prefix+'remote-edge.mjs']=replace(files[prefix+'remote-edge.mjs']," + repr(R.EDGE_OLD).encode() + b"," + repr(R.EDGE_NEW).encode() + b")"
                            + b"\n    files[prefix+'api-start.mjs']=replace(files[prefix+'api-start.mjs']," + repr(R.LAUNCHER_OLD).encode() + b"," + repr(R.LAUNCHER_NEW).encode() + b")")
    source = R.replace_once(source, ANCHOR, b"service['agent']['environment']=PLAN_B_AGENT(service['agent']['environment'])\n    " + ANCHOR)
    D = U.load('review33_v7_derive', source, '/sealed-plan-b/derive-review33-v7.py')
    D.PLAN_B_AGENT = agent_environment
    D.CORE = U.load('review33_v7_core', files['core-derive.py'], '/sealed-plan-b/core-derive-v7.py')
    D.bind(dict(apiParentImage=D1.OLD_IMAGE, agentParentImage=D1.OLD_AGENT_IMAGE, sourceCommit=receipt['sourceCommit'],
                apiImage=receipt['apiImage'], agentImage=D1.AGENT_IMAGE))
    require(D.AFTER == V7_ROOT and D.IMAGE == receipt['apiImage'] and D.AGENT_IMAGE == D1.AGENT_IMAGE, 'PLAN_B_DERIVATION_SCOPE')
    return D


def derive_both(R, U, files, D1, read32, web):
    """v6 must reproduce the live pins; v7 must differ from it only in the two Agent variables (and the pins that follow)."""
    Dv6 = R.derive_variant(U, files, D1, 'v6', V6_ROOT, R.HOTFIX_RECEIPT['sourceCommit'], R.HOTFIX_RECEIPT['apiImage'], True, True)
    Dv7 = derive_v7(R, U, files, D1)
    e6, e7 = Dv6.derive(read32, web.__getitem__), Dv7.derive(read32, web.__getitem__)
    pins = lambda e: dict(manifest=sha(e['ai-deployment-manifest.json']), template=sha(e['runtime/linux-runtime-template.json']))
    require(pins(e6) == V6, 'PLAN_B_V6_NOT_LIVE_RUNTIME')
    require(set(e6) == set(e7), 'PLAN_B_V7_FILE_SET')
    v6_name, v7_name = V6_ROOT.rsplit('/', 1)[1].encode(), V7_ROOT.rsplit('/', 1)[1].encode()   # paths and the folder name
    moved = {n: b.replace(V6_ROOT.encode(), V7_ROOT.encode()).replace(b"'" + v6_name + b"'", b"'" + v7_name + b"'") for n, b in e6.items()}
    require(sorted(n for n in e6 if moved[n] != e7[n]) == ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py'],
            'PLAN_B_V7_SCOPE')
    t6, t7 = json.loads(moved['runtime/linux-runtime-template.json']), json.loads(e7['runtime/linux-runtime-template.json'])
    a6, a7 = t6['compose']['services']['agent'].pop('environment'), t7['compose']['services']['agent'].pop('environment')
    require(t6 == t7 and a7 == agent_environment(a6), 'PLAN_B_V7_SCOPE')
    m6, m7 = json.loads(moved['ai-deployment-manifest.json']), json.loads(e7['ai-deployment-manifest.json'])
    require({k for k in set(m6) | set(m7) if m6.get(k) != m7.get(k)} == {'files', 'newTemplateSha256'}, 'PLAN_B_V7_SCOPE')
    return Dv6, Dv7, e6, e7, pins(e7)


def live_tree(C, root, expected):
    """A runtime directory that is (or was) live: every derived file exact. Codex's verify_staged is only for an inert
    tree (no file besides the derived ones, closed gate); a live tree also holds its open gate (admission/open.json), so
    anything else is reported by name, not refused."""
    destination = Path(root)
    C.directory(destination)
    require(all(C.read(destination / n, mode=0o444) == b for n, b in expected.items()), 'PLAN_B_RUNTIME_CHANGED')
    extra = sorted(p.relative_to(destination).as_posix() for p in destination.rglob('*')
                   if (p.is_file() or p.is_symlink()) and p.relative_to(destination).as_posix() not in expected)
    return dict(count=len(extra), names=extra[:20])


def view(D1, Dv6, Dv7, e6, read32):
    """What Codex's host_class reads from its derivation: before = review33 v6 (live), after = review33 v7."""
    return types.SimpleNamespace(ID=D1.ID, BEFORE=V6_ROOT, AFTER=V7_ROOT, PARENT=V6['manifest'], OLD_TEMPLATE=V6['template'],
        OLD_IMAGE=Dv6.IMAGE, IMAGE=Dv7.IMAGE, OLD_AGENT_IMAGE=D1.AGENT_IMAGE, AGENT_IMAGE=Dv7.AGENT_IMAGE, IMAGE_SOURCE=Dv7.IMAGE_SOURCE,
        SOURCE=D1.SOURCE, OLD_WEB=sha(e6['management-web/management-web-manifest.json']), AUTHORITY=D1.AUTHORITY,
        OLD_AUTHORITY=D1.OLD_AUTHORITY, sha=D1.sha, canonical=D1.canonical, derive=lambda read, web_read: Dv7.derive(read32, web_read))


def database_helper(R, U, S, files):
    """Codex's network-less schema helper (schema.py) under plan B's own container name and label."""
    raw = R.replace_once(files['schema.py'], b"NAME='ido-unified-schema-'+ID", b"NAME='ido-plan-b-policy-'+ID")
    raw = R.replace_once(raw, b"LABEL='io.ido.unified-schema-operation'", b"LABEL='io.ido.plan-b-policy-operation'")
    H = U.load('plan_b_database_helper', raw, '/sealed-plan-b/database-helper.py')
    H.INSTALL, H.VERIFY, H.INPUTS, H.DB = S.SCHEMA.INSTALL, S.SCHEMA.VERIFY, S.SCHEMA.INPUTS, S.DATABASE
    return H


def plan_b_class(Host, S, C, D1, Dv6, Dv7, e6, e7, v7_pins, read32, web, check_images, T, H, policy):
    R = S.RETENTION
    PLAN = dict(format='ido-review33-plan-b-v1', operation=FOLDER, beforeRuntime=V6_ROOT, afterRuntime=V7_ROOT,
        beforeManifest=V6['manifest'], afterManifest=v7_pins['manifest'], afterTemplate=v7_pins['template'], apiImage=Dv7.IMAGE,
        agentImage=Dv7.AGENT_IMAGE, agentEnvironment=AGENT_V7, previousAllowance=OLD_ALLOWANCE, allowance=NEW_ALLOWANCE,
        previousPolicySha256=OLD_POLICY, policySha256=NEW_POLICY, planSha256=PLAN_SHA, reboundCapabilities=['image', 'vision'],
        schema=SCHEMA_HEAD, migrationsExecuted=0, forwardStarts=1, recoveryStarts=1, windowSeconds=3600,
        automaticDatabaseRestore=False, paidCalls=0, mobileBuilds=0)
    forward_sql = lambda: T.build(operation=FOLDER, old_id=OLD_ALLOWANCE, new_id=NEW_ALLOWANCE, old_policy=OLD_POLICY, new_policy=NEW_POLICY,
                                  plan_sha256=PLAN_SHA, manifest=policy['manifest'], image_limit=IMAGE_LIMIT, vision_limit=VISION_LIMIT,
                                  expires_at=EXPIRES_AT)
    reverse_sql = lambda: T.build_reverse(operation=FOLDER, old_id=OLD_ALLOWANCE, new_id=NEW_ALLOWANCE, old_policy=OLD_POLICY, new_policy=NEW_POLICY)
    read_only = lambda sql: ('begin isolation level repeatable read read only;\n' + sql + '\nrollback;\n').encode()

    class PlanB(Host):
        def __init__(self):
            super().__init__()
            try:
                self.folder = C.PRIVATE / FOLDER
                self.recovery_folder = C.PRIVATE / RECOVERY_FOLDER
                self.policy_committed = False
                self.retention_swapped = False
                self.provisions = None
                self.ended = None
            except BaseException:
                self.progress.close(); raise

        def verify_delivery(self):
            self.lease()
            require(Dv6.derive(read32, web.__getitem__) == e6 and Dv7.derive(read32, web.__getitem__) == e7, 'PLAN_B_DERIVATION_CHANGED')
            for root, files_ in ((V6_ROOT, e6), (V7_ROOT, e7)):
                require(all(C.read(Path(root) / n, mode=0o444) == b for n, b in files_.items()), 'PLAN_B_RUNTIME_CHANGED')
            require(all(C.inspect('image', i)['Id'] == i for i in (Dv7.IMAGE, D1.AGENT_IMAGE)), 'PLAN_B_IMAGE_MISSING')
            return True

        def guard(self, action='select'):
            self.lease()
            require(self.intent is not None and self.intent['scope'] == PLAN
                    and json.loads(C.read(self.folder / 'intent.json', mode=0o400)) == self.intent, 'PLAN_B_INTENT_CHANGED')
            if self.cleanup_mode:
                require(action != 'start', 'PLAN_B_CLEANUP_CANNOT_START')
                return True
            elapsed = self.window.elapsed(self.intent['started'], self.window.clock())
            require(elapsed < (2700 if action == 'start' else 3600), 'PLAN_B_WINDOW_EXPIRED')
            return True

        # ---- read-only checks -------------------------------------------------------------------------------------
        def recovery_units(self):
            return {p: v for p, v in R.own(self, self.recovery_folder).items() if p.parent == R.ROOT}

        def verify_recovery(self):
            """Recovery attempt 5 brought v6 live, completed and owns the daily retention timer."""
            folder = self.recovery_folder
            C.directory(folder)
            value = lambda n: json.loads(C.read(folder / (n + '.json'), mode=0o400))
            require(sha(C.read(folder / 'maintenance.py', mode=0o400)) == RECOVERY_SCRIPT_SHA, 'PLAN_B_RECOVERY_RUNNER_CHANGED')
            require(value('complete') == {**self.complete_record('after'), 'manifestSha256': V6['manifest']}, 'PLAN_B_RECOVERY_NOT_COMPLETE')
            require(value('retention-taken-over') == dict(previousTimer=R.PREVIOUS + '.timer', timer=R.NAME + '.timer', retentionDays=30),
                    'PLAN_B_RECOVERY_RETENTION_RECORD')
            for name in ('failure', 'recovery-required', 'recovered-old'):
                require(not (folder / (name + '.json')).exists() and not (folder / (name + '.json')).is_symlink(), 'PLAN_B_RECOVERY_NOT_COMPLETE')
            return True

        def verify_retention(self, owner):
            """owner 'recovery': recovery-v5's units, enabled; 'plan-b': ours."""
            units = self.recovery_units() if owner == 'recovery' else {p: v for p, v in R.own(self).items() if p.parent == R.ROOT}
            R.verify_files(self, units)
            require(R.unit_state(self, R.NAME) == (b'enabled', b'active') and R.unit_state(self, R.PREVIOUS) == (b'disabled', b'inactive'),
                    'PLAN_B_RETENTION_STATE')
            return True

        def agent_container(self):
            state = self.reader.read(); identifier = state['resources']['container']['agent']
            value = C.inspect('container', identifier)
            require(value['Image'] == D1.AGENT_IMAGE and value['State']['Running'] is True, 'PLAN_B_AGENT_BINDING_CHANGED')
            environment = dict(item.split('=', 1) for item in value['Config']['Env'])
            require(self.reader.read() == state, 'PLAN_B_AGENT_BINDING_CHANGED')
            return identifier, {k: environment.get(k) for k in AGENT_V7}

        def agent_capabilities(self, available):
            """The running Agent: its two variables and what it reports (no model call, no credential read)."""
            identifier, environment = self.agent_container()
            require(environment == (AGENT_V7 if available else AGENT_V6), 'PLAN_B_AGENT_ENVIRONMENT')
            raw = C.docker(['exec', identifier, 'python', '-I', '-B', '-c', CAPABILITY_PROGRAM], timeout=30, limit=4096)
            require(json.loads(raw) == capabilities(available), 'PLAN_B_AGENT_CAPABILITY')
            return True

        def ai_state(self, committed):
            value = S.DATABASE.query(self, AI_STATE_SQL)
            if self.provisions is None and type(value) is dict and type(value.get('provisions')) is bool: self.provisions = value['provisions']
            if self.ended is None and type(value) is dict and type(value.get('endedUnresolvedCalls')) is int: self.ended = value['endedUnresolvedCalls']
            expected = ai_state(committed, self.provisions, self.ended)
            if value != expected:   # Name the differing fields (no values: ids and digests only live in the database).
                print(json.dumps(dict(status='plan-b-ai-state-difference', committedExpected=committed,
                    fields=sorted(k for k in set(expected) | set(value if type(value) is dict else {}) if (value or {}).get(k) != expected.get(k)))), flush=True)
                raise ValueError('PLAN_B_AI_STATE_CHANGED')
            return value

        def precheck(self):
            """Read-only. v6 live exactly as recorded; nothing is changed except staging v7 (done by main)."""
            require(not self.folder.exists() and not self.folder.is_symlink(), 'PLAN_B_ALREADY_CLAIMED')
            self.lease(); self.verify_delivery(); self.verify_recovery(); self.verify_retention('recovery'); self.verify_earlier()
            require(C.docker(['container', 'ls', '-aq', '--filter', 'label=io.ido.management-backup-rehearsal']).strip() == b'', 'PLAN_B_RESTORE_LEFTOVER')
            require(self.selected() == 'before' and self.health.verify_ready('before', True) is True, 'PLAN_B_V6_NOT_LIVE')
            require(self.gates['after'].verify() is False, 'PLAN_B_V7_GATE_OPEN')
            require(self.binding.verify_effective_units('before') is True, 'PLAN_B_UNITS_CHANGED')
            self.verify_release_inputs(); self.verify_startup_tls()
            images = check_images()
            native = S.NATIVE.host_preflight()
            require(self.live_review() == dict(database=DATABASE, systemIdentifier='7683155203019587622', databaseOid='16384',
                                               schemaHead=SCHEMA_HEAD), 'PLAN_B_DATABASE_IDENTITY')
            S.SCHEMA.live(self)
            self.live_database()
            state = self.ai_state(False)
            roles = self.restore_roles()
            self.agent_capabilities(False)
            return dict(status='plan-b-preflight-passed', restoreRoles=list(roles), earlierAttempts=list(EARLIER), selected='review33-v6', runtimeV7Staged=True, runtimeV7=v7_pins,
                policy=dict(previous=OLD_POLICY, new=NEW_POLICY, plan=PLAN_SHA, computedInAgentImage=True),
                allowanceProvisionTable=state['provisions'], endedUnresolvedCalls=state['endedUnresolvedCalls'], agentReportsUnavailable=True, recoveryV5Complete=True,
                retentionOwner=RECOVERY_FOLDER, hotfix=images, nativeHost=native, schema=SCHEMA_HEAD, servicesChanged=False,
                databaseWrites=0, paidCalls=0, mobileBuilds=0)

        def verify_earlier(self):
            """Each earlier attempt failed before the stop and reopened v6: no transaction claim, no retention handover."""
            for name in EARLIER:
                folder = C.PRIVATE / name
                C.directory(folder)
                failure = json.loads(C.read(folder / 'failure.json', mode=0o400))
                require(failure.get('phase') in ('close-and-check-idle', 'backup-and-rehearsal')
                        and (folder / 'recovered-v6.json').is_file(), 'PLAN_B_EARLIER_ATTEMPT_CHANGED')
                for record in ('stop-claim', 'forward-transaction-claim', 'retention-handover-claim', 'complete', 'recovery-required'):
                    require(not (folder / (record + '.json')).exists() and not (folder / (record + '.json')).is_symlink(), 'PLAN_B_EARLIER_ATTEMPT_CHANGED')
            return True

        def restore_roles(self):
            value = S.DATABASE.query(self, ROLES_SQL)
            roles = value.get('roles') if type(value) is dict else None
            require(type(roles) is list and len(roles) <= 50 and all(type(r) is str and re.fullmatch('[a-z_][a-z0-9_]{0,62}', r) for r in roles),
                    'PLAN_B_ROLE_NAMES')
            return tuple(roles)

        # ---- database ---------------------------------------------------------------------------------------------
        def rehearsal(self, container, user, database, restored):
            """Inside Codex's network-less restore container: the exact forward transaction, then its reverse, on the copy."""
            require(user == 'postgres' and database == DATABASE, 'PLAN_B_REHEARSAL_SCOPE')
            class Transport:
                @staticmethod
                def docker(args, data=None, **kw): return S.DATABASE.B.command(S.DATABASE.B.DOCKER + args, data, **kw)
            state = lambda: H.decode(H.execute(Transport, container, read_only(AI_STATE_SQL)))
            require(H.ledger(Transport, container) == H.INPUTS['after'], 'PLAN_B_REHEARSAL_BASELINE')
            require(state() == ai_state(False, self.provisions, self.ended), 'PLAN_B_REHEARSAL_BASELINE')
            require(H.decode(H.execute(Transport, container, forward_sql().encode())) == forward_result(self.provisions), 'PLAN_B_REHEARSAL_FORWARD')
            require(state() == ai_state(True, self.provisions, self.ended), 'PLAN_B_REHEARSAL_FORWARD')
            require(H.decode(H.execute(Transport, container, reverse_sql().encode())) == REVERSE_RESULT, 'PLAN_B_REHEARSAL_REVERSE')
            require(state() == ai_state(False, self.provisions, self.ended), 'PLAN_B_REHEARSAL_REVERSE')
            self.rehearsed = True
            return restored

        def backup(self):
            self.rehearsed = False
            roles = self.restore_roles()
            self.record('restore-roles', dict(roles=list(roles)))
            S.DATABASE.B.PLAN_B_ROLES = roles
            S.DATABASE.rehearse_upgrade = self.rehearsal
            proof = S.DATABASE.backup(self, upgrade=True)   # Codex: encrypted dump, isolated restore, fingerprints, then our hook.
            require(self.rehearsed is True, 'PLAN_B_REHEARSAL_SKIPPED')
            self.record('policy-rehearsal', dict(restoreRehearsed=True, forwardRehearsed=True, reverseRehearsed=True,
                forwardSqlSha256=sha(forward_sql().encode()), reverseSqlSha256=sha(reverse_sql().encode()), liveDatabaseWrites=0))
            return proof

        def transact(self, kind):
            """One transaction in a network-less database container on the stopped service's volume (Codex's schema helper)."""
            require(kind in ('forward', 'reverse'), 'PLAN_B_TRANSACTION_KIND')
            sql = (forward_sql() if kind == 'forward' else reverse_sql()).encode()
            expected = forward_result(self.provisions) if kind == 'forward' else REVERSE_RESULT
            self.guard(); self.stopped()
            require(self.reader.read()['resources']['volume']['app-db'] == H.VOLUME, 'PLAN_B_DATABASE_VOLUME_CHANGED')
            volume = C.inspect('volume', H.VOLUME)
            require(volume['Name'] == H.VOLUME and volume['Driver'] == 'local' and not volume.get('Options'), 'PLAN_B_DATABASE_VOLUME_CHANGED')
            require(not C.docker(['container', 'ls', '-aq', '--filter', 'name=^/' + H.NAME + '$']).strip(), 'PLAN_B_DATABASE_HELPER_EXISTS')
            require(C.inspect('image', H.DB_IMAGE)['Id'] == H.DB_IMAGE, 'PLAN_B_DATABASE_IMAGE_CHANGED')
            self.record(kind + '-transaction-claim', dict(name=H.NAME, volume=H.VOLUME, image=H.DB_IMAGE, sqlSha256=sha(sql), automaticRestore=False))
            state = lambda: H.decode(H.execute(C, H.NAME, read_only(AI_STATE_SQL)))
            created = False
            try:
                C.docker(['create', '--pull=never', '--name', H.NAME, '--label', H.LABEL + '=' + ID, '--network=none', '--restart=no',
                          '--log-driver=none', '--memory=512m', '--pids-limit=128', '--security-opt=no-new-privileges',
                          '--mount', 'type=volume,source=' + H.VOLUME + ',target=/var/lib/postgresql/data',
                          '--tmpfs', '/var/run/postgresql:rw,nosuid,nodev,size=16m', '--tmpfs', '/tmp:rw,nosuid,nodev,size=32m',
                          '--entrypoint=/usr/local/bin/docker-entrypoint.sh', H.DB_IMAGE, 'postgres', '-c', 'listen_addresses='], limit=4096)
                created = True
                H.helper(C); self.guard(); C.docker(['start', H.NAME], limit=4096)
                deadline = self.clock() + 45
                while True:
                    value = H.helper(C)
                    require(value['State']['Running'] is True and not value['State']['OOMKilled'], 'PLAN_B_DATABASE_START_FAILED')
                    try:
                        actual = H.decode(H.execute(C, H.NAME, H.IDENTITY_SQL.encode(), timeout=8)); break
                    except C.DeployError:
                        require(self.clock() < deadline, 'PLAN_B_DATABASE_START_TIMEOUT'); self.sleep(0.5)
                require(actual == H.IDENTITY and H.ledger(C, H.NAME) == H.INPUTS['after'], 'PLAN_B_DATABASE_IDENTITY')
                require(state() == ai_state(kind == 'reverse', self.provisions, self.ended), 'PLAN_B_AI_STATE_CHANGED')
                self.guard(); H.helper(C)
                if kind == 'forward': self.policy_committed = True   # From here a missing acknowledgement may mean COMMIT succeeded.
                try:
                    require(H.decode(H.execute(C, H.NAME, sql)) == expected, 'PLAN_B_TRANSACTION_UNCONFIRMED')
                    require(state() == ai_state(kind == 'forward', self.provisions, self.ended), 'PLAN_B_TRANSACTION_UNCONFIRMED')
                except BaseException:
                    try:
                        H.helper(C)
                        if state() == ai_state(kind == 'reverse', self.provisions, self.ended):
                            self.policy_committed = kind == 'reverse'
                            self.record(kind + '-transaction-rolled-back', dict(stateVerified=True))
                    except BaseException:
                        pass   # Unknown commit state: a forward transaction stays "committed".
                    raise
                if kind == 'reverse': self.policy_committed = False
                self.record(kind + '-transaction-committed', expected)
            finally:
                if created and C.docker(['container', 'ls', '-aq', '--filter', 'name=^/' + H.NAME + '$']).strip():
                    value = H.helper(C)
                    if value['State']['Running']: C.docker(['stop', '--time', '60', value['Id']], timeout=75, limit=4096)
                    stopped = H.helper(C)
                    require(stopped['Id'] == value['Id'] and stopped['State']['Running'] is False, 'PLAN_B_DATABASE_STOP_UNCONFIRMED')
                    C.docker(['rm', stopped['Id']], limit=4096)
                self.stopped()
            return True

        @staticmethod
        def clock():
            import time
            return time.monotonic()

        @staticmethod
        def sleep(seconds):
            import time
            time.sleep(seconds)

        # ---- retention --------------------------------------------------------------------------------------------
        def swap_retention(self):
            """recovery-v5's timer prunes only while v6 is selected: our runner takes the same unit names over (disabled
            until Codex's reopen enables it after every check)."""
            self.guard()
            old = self.recovery_units(); R.verify_files(self, old)
            require(R.unit_state(self, R.NAME) == (b'enabled', b'active')
                    and self.systemctl('show', R.NAME + '.service', '--property=ActiveState', '--value').strip() in (b'inactive', b'failed'),
                    'PLAN_B_RETENTION_STATE')
            self.record('retention-handover-claim', dict(timer=R.NAME + '.timer', previousRunner=RECOVERY_FOLDER + '/maintenance.py'))
            self.retention_swapped = True
            self.systemctl('disable', '--now', R.NAME + '.timer')
            require(R.unit_state(self, R.NAME) == (b'disabled', b'inactive'), 'PLAN_B_RETENTION_STATE')
            for path in old: path.unlink()
            self.systemctl('daemon-reload')
            for path, (raw, mode) in R.own(self).items(): C.write_new(path, raw, mode)
            C.command(['/usr/bin/systemd-analyze', 'verify', str(R.ROOT / (R.NAME + '.service')), str(R.ROOT / (R.NAME + '.timer'))], timeout=20)
            self.systemctl('daemon-reload'); R.verify(self)
            self.record('retention-installed', dict(timer=R.NAME + '.timer', retentionDays=30, enabled=False))

        def restore_retention(self):
            """v6 runs again: recovery-v5's exact units, enabled. Ours are removed only if they are exactly ours."""
            ours = {p: v for p, v in R.own(self).items() if p.parent == R.ROOT}
            timer = R.ROOT / (R.NAME + '.timer')
            if (timer.exists() or timer.is_symlink()) and C.read(timer, mode=0o644) == ours[timer][0]:
                self.systemctl('disable', '--now', R.NAME + '.timer')
            for path, (raw, mode) in ours.items():
                if path.exists() or path.is_symlink():
                    current = C.read(path, mode=mode)
                    if current == raw: path.unlink()
                    else: require(current == self.recovery_units()[path][0], 'PLAN_B_RETENTION_FOREIGN_UNIT')
            self.systemctl('daemon-reload')
            for path, (raw, mode) in self.recovery_units().items():
                if not path.exists() and not path.is_symlink(): C.write_new(path, raw, mode)
            self.systemctl('daemon-reload')
            R.verify_files(self, self.recovery_units())
            if R.unit_state(self, R.NAME) != (b'enabled', b'active'): self.systemctl('enable', '--now', R.NAME + '.timer')
            self.verify_retention('recovery')
            self.retention_swapped = False
            self.record('retention-restored', dict(timer=R.NAME + '.timer', runner=RECOVERY_FOLDER + '/maintenance.py'))

        # ---- v6 again -----------------------------------------------------------------------------------------------
        def reopen_v6(self, reverted):
            self.guard('finish')
            require(self.selected() == 'before' and self.health.verify_ready('before', False) is True, 'PLAN_B_V6_NOT_READY')
            require(self.web_health('before') is True)
            require(self.live_review() == self.expected_review(), 'PLAN_B_DATABASE_IDENTITY')
            self.ai_state(False)
            self.agent_capabilities(False)
            gate = self.gates['before']
            C.write_new(gate.DIRECTORY / 'open.json', gate.RECORD, 0o444)
            require(self.health.verify_ready('before', True) is True, 'PLAN_B_V6_NOT_READY')
            self.checkout_health(); self.unified_route_health(); self.account_deletion_health()
            self.verify_retention('recovery')
            self.record('recovered-v6', dict(runtime='before', manifestSha256=V6['manifest'], admissionOpen=True, policyReverted=reverted,
                                             agentArkPolicy=3, automaticDatabaseRestore=False))

        def restore_v6(self, stop_claimed):
            reverted = False
            if stop_claimed:
                self.stop_if_needed()
                if self.policy_committed:
                    self.transact('reverse'); reverted = True
                if self.retention_swapped: self.restore_retention()
                if self.selected() == 'after': self.select(reverse=True)
                self.start('before')
            elif self.retention_swapped:
                self.restore_retention()
            self.reopen_v6(reverted)
            return reverted

        def safe_stop(self):
            self.cleanup_mode = True
            try:
                if self.retention_swapped: R.disable_own(self)
            finally:
                self.close_gates(); self.stop_if_needed()
            self.record('recovery-required', dict(admissionOpen=False, automaticRetry=False, volumesRemoved=False, databasesRestored=False,
                                                  policyCommittedOrUncertain=self.policy_committed))

        # ---- the switch ---------------------------------------------------------------------------------------------
        def switch(self):
            pre = self.precheck()
            self.intent = dict(scope=PLAN, started=self.window.clock(), review=self.live_review(), progressSha256=sha(self.initial_raw),
                               state=self.reader.read(), provisions=self.provisions, endedUnresolvedCalls=self.ended, expiredUnpayablePaymentsTolerated=self.stale_payments)
            self.folder.mkdir(mode=0o700); C.fsync_directory(self.folder.parent)
            self.record('intent', self.intent)
            stop_claimed = False
            phase = 'close-and-check-idle'
            try:
                for p in ('close-and-check-idle', 'backup-and-rehearsal', 'stop', 'policy-transaction', 'select-v7', 'start-v7',
                          'agent-capabilities', 'retention-handover', 'verify-and-open'):
                    phase = p
                    print(json.dumps(dict(status='plan-b-progress', phase=phase)), flush=True)
                    self.guard()
                    if p == 'close-and-check-idle':
                        self.close_gates()
                        require(self.health.verify_ready('before', False) is True, 'PLAN_B_V6_NOT_READY')
                        self.live_database(); require(self.live_review() == self.expected_review(), 'PLAN_B_DATABASE_IDENTITY')
                        self.ai_state(False); self.verify_startup_tls()
                    elif p == 'backup-and-rehearsal':
                        self.backup(); self.live_database(); self.ai_state(False)
                    elif p == 'stop':
                        self.record('stop-claim', dict(units=list(self.units.UNITS))); stop_claimed = True
                        self.systemctl('stop', *self.units.UNITS, timeout=630); self.stopped()
                    elif p == 'policy-transaction': self.transact('forward')
                    elif p == 'select-v7': self.select()
                    elif p == 'start-v7': self.start('after')
                    elif p == 'agent-capabilities': self.agent_capabilities(True); self.ai_state(True)
                    elif p == 'retention-handover': self.swap_retention()
                    else: self.reopen('after')   # Codex: every post-start check, open, more checks, retention take-over, complete.
                return dict(status='creation-review33-plan-b-live', runtime=V7_ROOT, runtimeManifestSha256=v7_pins['manifest'],
                    runtimeTemplateSha256=v7_pins['template'], apiImage=Dv7.IMAGE, agentImage=Dv7.AGENT_IMAGE, agentArkPolicy=6,
                    allowance=NEW_ALLOWANCE, policySha256=NEW_POLICY, previousAllowanceKept=True, wearableAndVehicleAvailable=True,
                    provisionRecorded=self.provisions, schema=SCHEMA_HEAD, migrationsExecuted=0, admissionOpen=True,
                    retentionTimer=R.NAME + '.timer', preflight=pre['status'], monthlyCapsSetOnPlatformPage=False,
                    automaticDatabaseRestore=False, paidCalls=0, mobileBuilds=0, paymentTested=False)
            except BaseException as error:
                failure = dict(phase=phase, code=code(error), automaticRetry=False)
                print(json.dumps(dict(status='plan-b-recovering', **failure)), flush=True)
                try:
                    self.close_gates(); self.record('failure', failure)
                    reverted = self.restore_v6(stop_claimed)
                    return dict(status='plan-b-restored-v6', admissionOpen=True, failure=failure, policyReverted=reverted, agentArkPolicy=3,
                                automaticRetry=False, automaticDatabaseRestore=False, mobileBuilds=0)
                except BaseException as recovery:
                    print(json.dumps(dict(status='plan-b-restore-failed', code=code(recovery))), flush=True)
                    try:
                        self.close_gates(); self.safe_stop()
                    except BaseException as stop:
                        print(json.dumps(dict(status='plan-b-stop-failed', code=code(stop))), flush=True)
                        raise
                    return dict(status='plan-b-recovery-required', admissionOpen=False, failure=failure, restoreFailure=code(recovery),
                                policyCommittedOrUncertain=self.policy_committed, automaticRetry=False, automaticDatabaseRestore=False, mobileBuilds=0)

    return PlanB


def policy_digests(C, D1, e6):
    """The engine's own code inside the exact Agent image, offline: the live configuration reproduces the recorded v3
    digest; the v6 digest and the plan digest equal the exporter's."""
    environment = json.loads(e6['runtime/linux-runtime-template.json'])['compose']['services']['agent']['environment']
    configuration = ark_configuration(environment)
    old, new = allowance_manifest(3, OLD_ALLOWANCE, configuration), allowance_manifest(6, NEW_ALLOWANCE, configuration)
    run = ['run', '--rm', '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
           '--user=1000:1000', '--memory=512m', '--pids-limit=128', '--label', 'io.ido.ai-maintenance-execution=' + ID,
           '--entrypoint=python', D1.AGENT_IMAGE, '-I', '-B', '-c', POLICY_PROGRAM, canonical(old), canonical(new)]
    value = json.loads(C.transient(run, D1.AGENT_IMAGE, timeout=120, limit=65536))
    return verify_policy(value, new)


def verify_policy(value, new):
    require(value['oldPolicy'] == OLD_POLICY, 'PLAN_B_LIVE_POLICY_NOT_V3')
    require(6 in value['settingsVersions'] and value['environmentVersion'] == 6, 'PLAN_B_AGENT_IMAGE_WITHOUT_V6')
    require(value['newPolicy'] == NEW_POLICY and value['planSha256'] == PLAN_SHA and value['canProvision'] is True
            and value['manifest'] == new and sha(canonical(dict(manifest=value['manifest'], policy_sha256=NEW_POLICY)).encode()) == PLAN_SHA,
            'PLAN_B_POLICY_DIGEST')
    return value


def main(action):
    require(action in ACTIONS, 'PLAN_B_ACTION_REQUIRED')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0)); os.umask(0o077)
    R = load('review33_recovery_v5', unpack(RECOVERY_ENTRY, RECOVERY_SCRIPT_SHA, 'PLAN_B_RECOVERY_CONTROLLER_CHANGED'), '/sealed-plan-b/recover.py')
    T = load('plan_b_transition', unpack(TRANSITION_ENTRY, TRANSITION_SHA, 'PLAN_B_TRANSITION_CHANGED'), '/sealed-plan-b/transition.py')
    U = R.sealed_codex(Path(__file__))   # Codex's entry: its __file__ is this script, so the retention unit runs this controller.
    value, files = U.payload()
    D1, E, value = U.prepare(value, files)   # Reads and verifies the original review33 image receipt.
    common = files['deployment-common.py']
    if action == 'prune-creation-review33':
        old = b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n"
        common = R.replace_once(common, old, old.replace(b"dir='/run'", b'dir=PRIVATE'))
    C = U.load('unified_common', common, Path(D1.BEFORE) / 'operations/deployment-common.py'); C.target()
    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}
    read32 = lambda n: C.read(Path(D1.BEFORE) / n)
    expected1 = D1.derive(read32, web.__getitem__)
    require(sha(expected1['ai-deployment-manifest.json']) == R.V1['manifest'] and sha(expected1['runtime/linux-runtime-template.json']) == R.V1['template'],
            'PLAN_B_RUNTIME_PIN')
    Dv6, Dv7, e6, e7, v7_pins = derive_both(R, U, files, D1, read32, web)
    require(v7_pins == V7, 'PLAN_B_V7_PINS')
    v6_tree = live_tree(C, V6_ROOT, e6)   # Live v6: its gate is open (lesson E21: verify_staged is for inert trees only).
    policy = None
    if action == 'prune-creation-review33':
        live_tree(C, V7_ROOT, e7)          # Live v7 after the switch, gate open.
    else:
        U.verify_images(C, D1, value, files)   # The original receipt and both original successor proofs, unchanged.
        R.verify_hotfix(C, E, D1, Dv6)          # The API image both runtimes use (17a8c19a).
        policy = policy_digests(C, D1, e6)
        initial = C.read(C.PRIVATE / 'progress.json', mode=0o600)
        lease = C.Progress(json.loads(initial)['manifestSha256'])
        try:
            require(C.read(C.PRIVATE / 'progress.json', mode=0o600) == initial, 'PLAN_B_LEASE_CHANGED')
            E.stage(C, types.SimpleNamespace(AFTER=V7_ROOT), e7)
        finally:
            lease.close()
    original = E.load

    def components(name, raw, path):
        if name == 'mainline_backup': raw = R.replace_once(raw, RESTORE_ANCHOR, RESTORE_ROLES + RESTORE_ANCHOR)
        m = original(name, raw, path)
        if name == 'mainline_backup': m.PLAN_B_ROLES = ()   # set from the live database right before the backup
        if name == 'mainline_switch':
            factory = m.host_class
            def host_class(*a, **k):
                H = database_helper(R, U, m, files)
                return plan_b_class(factory(*a, **k), m, C, D1, Dv6, Dv7, e6, e7, v7_pins, read32, web,
                                    lambda: R.verify_hotfix(C, E, D1, Dv6), T, H, policy)
            m.host_class = host_class
        return m
    E.load = components
    host = E.compose(C, view(D1, Dv6, Dv7, e6, read32), e7, web, value, files)
    try:
        if action == 'preflight-plan-b': result = host.precheck()
        elif action == 'switch-plan-b': result = host.switch()
        else: result = host.maintain()
        result['controllerCommit'] = SOURCE_COMMIT
        if action == 'preflight-plan-b': result['v6NonDerivedFiles'] = v6_tree
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0 if result['status'] in ('plan-b-preflight-passed', 'creation-review33-plan-b-live', 'creation-review33-retention-complete') else 2
    finally:
        host.close()


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'PLAN_B_ARGUMENTS')
        sys.exit(main(sys.argv[1]))
    except BlockingIOError:
        if len(sys.argv) == 2 and sys.argv[1] == 'prune-creation-review33':
            print(json.dumps(dict(status='creation-review33-retention-skipped-maintenance-busy')), flush=True); sys.exit(0)
        print(json.dumps(dict(status='plan-b-refused', code='PLAN_B_MAINTENANCE_BUSY')), flush=True); sys.exit(1)
    except Exception as error:
        print(json.dumps(dict(status='plan-b-refused', code=code(error), automaticRetry=False, automaticDatabaseRestore=False,
                              mobileBuilds=0)), flush=True)
        sys.exit(1)
