"""Rehearse the plan B transaction on a copy of the production-shaped 0148 database (local container only).

  PLAN_B_TEST_CONTAINER=ido-repro0148-pg <engine-venv python> -B -m unittest ops/plan-b-ark-policy-v6-20261108/test_transition.py

The engine's own code (app.models.allowance_plan) builds the v6 manifest and digests, as the controller does inside the
Agent image on the host. Skipped when the container or the engine dependencies are unavailable.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(ROOT / 'ido-ai-engine' / 'backend'))
import transition  # noqa: E402
import switch  # noqa: E402  (stdlib only; its sealed pins stay None here)

CONTAINER = os.environ.get('PLAN_B_TEST_CONTAINER', '')
TEMPLATE = 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
OLD_ID = 'ai-staging-20260911-mobile-34bcd682'
V3 = 'b9d045b128adb358b828040950b73d06d2fd894fae899caf86e663ab8e54ee42'
CONFIG = dict(image_model='doubao-seedream-5-0-pro-260628', vision_model='doubao-seed-2-1-pro-260628',
              reference_origins=['https://staging.fcztcx.com'], image_origins=['https://ark-acg-cn-beijing.tos-cn-beijing.volces.com'],
              vision_max_output_tokens=4000)
TARGET = dict(hostname='app-db', port=5432, database=TEMPLATE, role='postgres', schema_name='public')


def engine():
    try:
        from app.models.allowance_plan import parse_manifest, prepare_allowance
        return parse_manifest, prepare_allowance
    except ImportError:
        return None


def psql(database, sql, check=True):
    r = subprocess.run(['docker', 'exec', '-i', CONTAINER, 'psql', '-X', '-U', 'postgres', '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1'],
                       input=sql.encode(), capture_output=True, timeout=120, env=dict(os.environ, MSYS_NO_PATHCONV='1'))
    if check and r.returncode:
        raise AssertionError(r.stderr.decode(errors='replace')[-800:])
    return r


def manifest(version, allowance_id, images, visions, expiry):
    return dict(version=version, deployment_ref='creation-review33', authorization_ref='user-2026-11-08-plan-b', allowance_id=allowance_id,
                target=TARGET, configuration=CONFIG, image_limit=images, vision_limit=visions, expires_at=expiry)


class TransitionCases:
    WITH_PROVISIONS = False

    def setUp(self):
        self.db = 'planb_' + uuid.uuid4().hex[:12]
        psql('postgres', f'create database {self.db} template {TEMPLATE};')
        parse, prepare = engine()
        old = parse(json.dumps(manifest(3, OLD_ID, 200, 800, '2026-12-11T00:00:00.000Z')).encode())
        self.assertEqual(old.policy_sha256, V3)   # The configuration reproduces the live v3 digest.
        new = parse(json.dumps(manifest(6, 'ai-staging-20261108-v6-34bcd682', 500, 2000, '2027-11-08T00:00:00.000Z')).encode())
        self.new, self.prepared = new, prepare(new)
        oldm = transition.canonical(old.model_dump(mode='json'))
        review = 'a' * 64
        if self.WITH_PROVISIONS:   # allowance_cli's own table (engine migration 0006); the live database has none.
            psql(self.db, (ROOT / 'ido-ai-engine/backend/migrations/0006_model_allowance_provisions.sql').read_text(encoding='utf-8'))
        psql(self.db, f"""
            insert into agent_model_allowances(id,policy_sha256,image_limit,vision_limit,expires_at) values('{OLD_ID}','{V3}',200,800,'2026-12-11T00:00:00Z');
            {"insert into agent_model_allowance_provisions(allowance_id,plan_sha256,manifest) values('" + OLD_ID + "','" + old.plan_sha256 + "',$m$" + oldm + "$m$::jsonb);" if self.WITH_PROVISIONS else ""}
            update ai_operations.settings set enabled=true;
            insert into ai_operations.bindings(capability,scope,policy_sha256) values('image','{OLD_ID}','{V3}'),('vision','{OLD_ID}','{V3}'),('dialogue','dialogue-scope','{'d' * 64}');
            insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values('review','{'e' * 64}','{'e' * 64}','{review}');
        """)

    def tearDown(self):
        psql('postgres', f'drop database if exists {self.db} with (force);')

    def sql(self, operation='plan-b-test'):
        m = self.new
        return transition.build(operation=operation, old_id=OLD_ID, new_id=m.allowance_id, old_policy=V3,
                                new_policy=self.prepared['policy_sha256'], plan_sha256=self.prepared['plan_sha256'],
                                manifest=self.prepared['manifest'], image_limit=m.image_limit, vision_limit=m.vision_limit, expires_at=m.expires_at)

    def state(self):
        return psql(self.db, """select json_build_object(
            'allowances',(select json_agg(json_build_object('id',id,'policy',policy_sha256,'revoked',revoked) order by id) from agent_model_allowances),
            'provisions',to_regclass('public.agent_model_allowance_provisions') is not null,
            'bindings',(select json_agg(json_build_object('c',capability,'s',scope,'p',policy_sha256) order by capability) from ai_operations.bindings),
            'audit',(select count(*) from platform_admin_audit_events where action='ai.operations.policy-transitioned'))::text;""").stdout.decode().strip()

    def test_transition_commits_once_and_the_new_agent_pair_reserves(self):
        self.assertEqual(self.prepared['policy_sha256'], '4dff895bf24c4298ce7c41f67b4d702bbbbe8a511957b175ea76875d4c73381d')
        out = [l for l in psql(self.db, self.sql()).stdout.decode().splitlines() if l.strip()]
        self.assertEqual(len(out), 1)
        result = json.loads(out[0])
        self.assertEqual(result, dict(status='plan-b-policy-transition-committed', allowance=self.new.allowance_id,
                                      policySha256=self.prepared['policy_sha256'], reboundCapabilities=['image', 'vision'], previousAllowanceKept=True,
                                      provisionRecorded=self.WITH_PROVISIONS))
        state = json.loads(self.state())
        self.assertEqual({b['c']: (b['s'], b['p']) for b in state['bindings']}, {
            'image': (self.new.allowance_id, self.prepared['policy_sha256']), 'vision': (self.new.allowance_id, self.prepared['policy_sha256']),
            'dialogue': ('dialogue-scope', 'd' * 64), 'review': ('e' * 64, 'e' * 64)})
        self.assertEqual(state['audit'], 1)
        if self.WITH_PROVISIONS:
            # The provision row is exactly what allowance_cli apply would store: the official parser accepts it as the same plan.
            parse, _ = engine()
            stored = psql(self.db, f"select manifest::text||'|'||plan_sha256 from agent_model_allowance_provisions where allowance_id='{self.new.allowance_id}'").stdout.decode().strip()
            raw, plan = stored.rsplit('|', 1)
            self.assertEqual(parse(transition.canonical(json.loads(raw)).encode()).plan_sha256, plan)
        # What the v6 Agent does on its first image call (ai_operations.reserve): the new pair passes, the old pair is refused.
        ok = psql(self.db, f"select ai_operations.reserve('image','{self.new.allowance_id}','{self.prepared['policy_sha256']}','intent-1','{'f' * 64}');")
        self.assertEqual(ok.stdout.decode().strip(), 't')
        refused = psql(self.db, f"select ai_operations.reserve('image','{OLD_ID}','{V3}','intent-2','{'f' * 64}');", check=False)
        self.assertIn('AI_OPERATIONS_BINDING_CONFLICT', refused.stderr.decode())
        # A second run is refused and changes nothing.
        before = self.state()
        again = psql(self.db, self.sql(), check=False)
        self.assertIn('PLAN_B_NEW_ALLOWANCE_EXISTS', again.stderr.decode())
        self.assertEqual(self.state(), before)

    def reverse(self):
        return transition.build_reverse(operation='plan-b-test', old_id=OLD_ID, new_id=self.new.allowance_id, old_policy=V3,
                                        new_policy=self.prepared['policy_sha256'])

    def test_reverse_restores_the_v3_pair_while_the_new_allowance_is_unused(self):
        original = json.loads(self.state())
        psql(self.db, self.sql())
        out = [l for l in psql(self.db, self.reverse()).stdout.decode().splitlines() if l.strip()]
        self.assertEqual(len(out), 1)
        self.assertEqual(json.loads(out[0]), dict(status='plan-b-policy-transition-reverted', allowance=OLD_ID, policySha256=V3,
                                                  reboundCapabilities=['image', 'vision']))
        state = json.loads(self.state())
        self.assertEqual({k: v for k, v in state.items() if k != 'audit'}, {k: v for k, v in original.items() if k != 'audit'})
        self.assertEqual(state['audit'], 1)   # the forward event stays; the reverse has its own action
        self.assertEqual(psql(self.db, "select count(*) from platform_admin_audit_events where action='ai.operations.policy-reverted'").stdout.decode().strip(), '1')
        ok = psql(self.db, f"select ai_operations.reserve('image','{OLD_ID}','{V3}','intent-r','{'f' * 64}');")
        self.assertEqual(ok.stdout.decode().strip(), 't')
        # The forward transaction can run again afterwards (same new id).
        self.assertEqual(json.loads(psql(self.db, self.sql('plan-b-test-2')).stdout.decode().strip().splitlines()[-1])['status'], 'plan-b-policy-transition-committed')

    def test_reverse_refuses_once_the_new_pair_reserved_a_call(self):
        psql(self.db, self.sql())
        psql(self.db, f"select ai_operations.reserve('vision','{self.new.allowance_id}','{self.prepared['policy_sha256']}','intent-v','{'f' * 64}');")
        before = self.state()
        self.assertIn('PLAN_B_NEW_ALLOWANCE_USED', psql(self.db, self.reverse(), check=False).stderr.decode())
        self.assertEqual(self.state(), before)

    def test_reverse_refuses_before_the_forward_transaction(self):
        before = self.state()
        self.assertIn('PLAN_B_NEW_ALLOWANCE_CHANGED', psql(self.db, self.reverse(), check=False).stderr.decode())
        self.assertEqual(self.state(), before)

    def test_the_controller_state_query_reads_each_state_exactly(self):
        """switch.AI_STATE_SQL on the real schema, wrapped as the controller's helper reads it, before/after/reverted."""
        read = lambda: json.loads(psql(self.db, 'begin isolation level repeatable read read only;\n' + switch.AI_STATE_SQL + '\nrollback;\n').stdout.decode().strip())
        self.assertEqual(read(), switch.ai_state(False, self.WITH_PROVISIONS))
        out = json.loads(psql(self.db, self.sql()).stdout.decode().strip())
        self.assertEqual(out, switch.forward_result(self.WITH_PROVISIONS))
        self.assertEqual(read(), switch.ai_state(True, self.WITH_PROVISIONS))
        self.assertEqual(json.loads(psql(self.db, self.reverse()).stdout.decode().strip()), switch.REVERSE_RESULT)
        self.assertEqual(read(), switch.ai_state(False, self.WITH_PROVISIONS))

    def unresolved(self, status, capability='image'):
        """An unresolved model call under the old allowance whose task has the given status (None: no task row)."""
        task, user, project = (str(uuid.uuid4()) for _ in range(3))
        if status:
            snapshot = json.dumps(dict(task_id=task, task_version=1, status=status, context=dict(user_id=user, project_id=project)))
            psql(self.db, f"insert into agent_runtime_tasks(id,user_id,project_id,task_version,status,snapshot) values('{task}','{user}','{project}',1,'{status}','{snapshot}'::jsonb);")
        psql(self.db, f"""insert into agent_model_invocations(allowance_id,invocation_sha256,task_id,user_id,project_id,capability,request_sha256,claim_token)
            values('{OLD_ID}','{uuid.uuid4().hex * 2}','{task}','{user}','{project}','{capability}','{'2' * 64}',gen_random_uuid());""")

    def test_live_shape_unresolved_calls_of_failed_tasks_do_not_block(self):
        """2026-11-08 live: 4 calls without receipt, all under failed tasks (immutable, can never resume)."""
        for capability in ('image', 'image', 'vision', 'vision'): self.unresolved('failed', capability)
        read = lambda: json.loads(psql(self.db, 'begin isolation level repeatable read read only;\n' + switch.AI_STATE_SQL + '\nrollback;\n').stdout.decode().strip())
        self.assertEqual(read(), switch.ai_state(False, self.WITH_PROVISIONS, 4))
        self.assertEqual(json.loads(psql(self.db, self.sql()).stdout.decode().strip()), switch.forward_result(self.WITH_PROVISIONS))
        self.assertEqual(read(), switch.ai_state(True, self.WITH_PROVISIONS, 4))
        self.assertEqual(json.loads(psql(self.db, self.reverse()).stdout.decode().strip()), switch.REVERSE_RESULT)
        self.assertEqual(read(), switch.ai_state(False, self.WITH_PROVISIONS, 4))

    def test_refuses_with_an_unresolved_call_of_a_running_task(self):
        self.unresolved('failed'); self.unresolved('running')
        before = self.state()
        self.assertIn('PLAN_B_MODEL_CALL_UNRESOLVED', psql(self.db, self.sql(), check=False).stderr.decode())
        self.assertEqual(self.state(), before)

    def test_refuses_with_an_unresolved_model_call_and_changes_nothing(self):
        psql(self.db, f"""insert into agent_model_invocations(allowance_id,invocation_sha256,task_id,user_id,project_id,capability,request_sha256,claim_token)
            values('{OLD_ID}','{'1' * 64}',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'image','{'2' * 64}',gen_random_uuid());""")
        before = self.state()
        refused = psql(self.db, self.sql(), check=False)
        self.assertIn('PLAN_B_MODEL_CALL_UNRESOLVED', refused.stderr.decode())
        self.assertEqual(self.state(), before)

    def test_refuses_when_the_bindings_are_not_the_recorded_v3_pair(self):
        psql(self.db, f"update ai_operations.bindings set policy_sha256='{'9' * 64}' where capability='vision';")
        before = self.state()
        self.assertIn('PLAN_B_BINDINGS_CHANGED', psql(self.db, self.sql(), check=False).stderr.decode())
        self.assertEqual(self.state(), before)


@unittest.skipUnless(CONTAINER and engine(), 'needs PLAN_B_TEST_CONTAINER and the engine dependencies')
class LiveShapedDatabase(TransitionCases, unittest.TestCase):
    """As the live database: no allowance_cli provisions table (the v3 allowance was provisioned without it)."""


@unittest.skipUnless(CONTAINER and engine(), 'needs PLAN_B_TEST_CONTAINER and the engine dependencies')
class WithProvisionsTable(TransitionCases, unittest.TestCase):
    WITH_PROVISIONS = True


@unittest.skipUnless(CONTAINER, 'needs PLAN_B_TEST_CONTAINER')
class RestoreFixture(unittest.TestCase):
    """2026-11-09 switch attempt 1: Codex's restore fixture (only its superuser) could not restore the 0148 dump
    (role ido_display_source_eraser_v1 owns erase_display_payloads_v1). With the source's roles created first, the
    exact pg_restore of Codex's backup succeeds and keeps the owner."""

    def test_codex_restore_needs_the_source_roles_first(self):
        env = dict(os.environ, MSYS_NO_PATHCONV='1')
        image = subprocess.run(['docker', 'inspect', CONTAINER, '--format', '{{.Config.Image}}'], capture_output=True, env=env).stdout.decode().strip()
        dump = subprocess.run(['docker', 'exec', CONTAINER, 'pg_dump', '--no-password', '-U', 'postgres', '-d', TEMPLATE, '--format=custom'],
                              capture_output=True, env=env, timeout=300).stdout
        roles = json.loads(psql(TEMPLATE, switch.ROLES_SQL).stdout.decode().strip())['roles']
        self.assertIn('ido_display_source_eraser_v1', roles)
        name = 'planb-restore-' + uuid.uuid4().hex[:8]
        run = lambda *a, data=None: subprocess.run(['docker', *a], input=data, capture_output=True, env=env, timeout=300)
        restore = ['exec', '-i', name, 'pg_restore', '--no-password', '--exit-on-error', '--single-transaction', '-U', 'postgres', '-d', TEMPLATE]
        def fresh():   # Codex's fixture: empty database, only its superuser, no network
            run('rm', '-f', name)
            run('run', '-d', '--name', name, '--network', 'none', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_USER=postgres',
                '-e', 'POSTGRES_DB=' + TEMPLATE, image)
            for _ in range(60):
                ready = run('exec', name, 'pg_isready', '-U', 'postgres', '-d', TEMPLATE).returncode == 0
                if ready and run('exec', name, '/bin/sh', '-c', 'test "$(cat /proc/1/comm)" = postgres').returncode == 0: return
                time.sleep(1)
            self.fail('fixture did not start')
        try:
            fresh()
            failed = run(*restore, data=dump)   # Codex's restore as it ran: refused on the missing role
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn(b'role "ido_display_source_eraser_v1" does not exist', failed.stderr)
            fresh()
            for role in roles:   # the patched step: same command form as switch.RESTORE_ROLES
                created = run('exec', '-i', name, 'psql', '-X', '--no-password', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'postgres', '-d', TEMPLATE,
                              data=('CREATE ROLE "' + role + '" NOLOGIN;\n').encode())
                self.assertEqual(created.returncode, 0, created.stderr)
            restored = run(*restore, data=dump)
            self.assertEqual(restored.returncode, 0, restored.stderr[-800:])
            owner = run('exec', name, 'psql', '-X', '-U', 'postgres', '-d', TEMPLATE, '-qAt', '-c',
                        "select max(id) from app_schema_migrations; select pg_get_userbyid(proowner) from pg_proc where proname='erase_display_payloads_v1';")
            self.assertEqual(owner.stdout.decode().split(), ['0148_display_payload_erasure_candidate', 'ido_display_source_eraser_v1'])
        finally:
            run('rm', '-f', name)


class Inputs(unittest.TestCase):
    def test_rejects_unsafe_values_before_building_sql(self):
        base = dict(operation='op', old_id='a', new_id='b', old_policy='1' * 64, new_policy='2' * 64, plan_sha256='3' * 64,
                    manifest=dict(allowance_id='b', version=6, image_limit=1, vision_limit=1, expires_at='2027-01-01T00:00:00.000Z'),
                    image_limit=1, vision_limit=1, expires_at='2027-01-01T00:00:00.000Z')
        self.assertIn('begin;', transition.build(**base))
        for change in (dict(new_id="b'; drop table x; --"), dict(old_policy='x'), dict(new_id='a'), dict(operation='Op!'),
                       dict(manifest={**base['manifest'], 'version': 3}), dict(image_limit=0, vision_limit=0),
                       dict(manifest={**base['manifest'], 'note': transition.TAG})):
            with self.assertRaises(ValueError):
                transition.build(**{**base, **change})


if __name__ == '__main__':
    unittest.main()
