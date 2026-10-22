"""Independent readonly host tests. Docker/SQL/systemd are recording fixtures.

The live binding tests execute the real public linux-docker verifier against
synthetic full Docker inspect documents, never a business container or secret.
"""
import copy
import ast
import base64
import contextlib
import io
import importlib.util
import gzip
import json
import os
from pathlib import Path
import sys
import types
import tempfile
import threading
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
OPS = Path('/publicops') if sys.platform == 'linux' else Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/ops')


def load(path, name):
    s = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(s)
    sys.modules[name] = m
    s.loader.exec_module(m)
    return m


H = load(HERE / 'host-runtime-control.py', 'independent_host')
B = load(HERE / 'strict-live-database-binding.py', 'independent_live_binding')
L = load(HERE / 'run-controller-template.py', 'independent_loader')


def source(name):
    return (OPS / 'mobile-candidate' / name).read_bytes().replace(b'\r\n', b'\n')


class LiveFixture:
    def __init__(self):
        self.calls = []
        raw = source('linux-runtime.py')
        rt = types.ModuleType('fixture_pinned_runtime')
        exec(compile(raw, '<public-runtime>', 'exec'), rt.__dict__)
        template = json.loads(source('linux-runtime-template.json'))
        rt.TEMPLATE_SHA256 = B.digest(template)
        st = types.ModuleType('fixture_pinned_state')
        st.RUNTIME = rt
        src = source('linux-state.py')
        start = src.index(b'SPEC = importlib.util.spec_from_file_location(')
        end = src.index(b'SPEC.loader.exec_module(RUNTIME)\n', start) + len(b'SPEC.loader.exec_module(RUNTIME)\n')
        exec(compile(src[:start] + src[end:], '<public-state>', 'exec'), st.__dict__)
        self.files = {'runtime/linux-docker.py': source('linux-docker.py'), 'runtime/linux-runtime.py': raw,
                      'runtime/linux-runtime-template.json': source('linux-runtime-template.json')}
        self.prepared = types.SimpleNamespace(parent_files=self.files, expected_files=self.files, recheck=lambda: True)
        self.runtimes = {'before': {'manifest': {'newTemplateSha256': rt.TEMPLATE_SHA256}, 'template': template, 'state': st},
                         'after': {'manifest': {'newTemplateSha256': 'f' * 64}, 'template': template, 'state': st}}
        self.state = {'format': st.FORMAT, 'executionId': B.ID, 'authoritySha256': B.AUTHORITY,
            'runtimeTemplateSha256': rt.TEMPLATE_SHA256, 'revision': 3, 'status': 'ready', 'pending': None,
            'resources': {'container': {r: format(i + 1, '064x') for i, r in enumerate(st.ROLES['container'])},
                          'network': {r: format(i + 100, '064x') for i, r in enumerate(st.ROLES['network'])},
                          'volume': {r: 'ido-mobile-candidate-v1-' + B.ID + '-' + r for r in B.ROLES}}}
        self.reader = types.SimpleNamespace(read=lambda: copy.deepcopy(self.state))
        self.C = types.SimpleNamespace(docker=self.docker, inspect=self.inspect)
        self.binding = B.StrictDatabaseBinding(self)
        _, self.v, self.plan = self.binding._authenticated(self.state)
        self.objects = {}
        for role in B.ROLES:
            spec = self.plan['volumes'][role]
            self.objects['volume', spec['name']] = dict(Name=spec['name'], Driver='local', Scope='local',
                Labels=spec['labels'], Options=None, Mountpoint='/var/lib/docker/volumes/' + spec['name'] + '/_data')
        for nr in ('app-data', 'identity-data'):
            spec = self.plan['networks'][nr]
            cid = self.state['resources']['network'][nr]
            self.objects['network', cid] = dict(Id=cid, Name=spec['name'], Driver='bridge', Scope='local',
                Internal=spec['internal'], EnableIPv6=False, Attachable=False, Ingress=False, Labels=spec['labels'],
                IPAM={'Driver': 'default', 'Options': None, 'Config': [{'Subnet': '172.25.0.0/16', 'Gateway': '172.25.0.1'}]},
                Containers={})
        for role, cid in self.state['resources']['container'].items():
            if role not in B.ROLES:
                self.objects['container', cid] = dict(Id=cid, Mounts=[], HostConfig={'NetworkMode': 'none'})
                continue
            s = self.plan['compose']['services'][role]
            img = dict(Id=s['image'], Os='linux', Architecture='amd64', Config={'Env': [], 'User': '', 'WorkingDir': ''})
            self.objects['image', s['image']] = img
            config = dict(Image=s['image'], Labels=s['labels'], Env=[k + '=' + v for k, v in s.get('environment', {}).items()],
                Entrypoint=s['entrypoint'][:1], Cmd=s['entrypoint'][1:] + s.get('command', []), User=s.get('user', ''),
                WorkingDir='', OpenStdin=True, StdinOnce=True, Tty=False, Domainname='', ExposedPorts={})
            if 'healthcheck' in s:
                config['Healthcheck'] = dict(Test=s['healthcheck']['test'], Interval=1000000000, Timeout=3000000000, Retries=60)
            host = dict(Privileged=False, ReadonlyRootfs=s.get('read_only', False), AutoRemove=False, PublishAllPorts=False,
                Memory=self.v.megabytes(s['mem_limit']), MemorySwap=2*self.v.megabytes(s['mem_limit']), MemoryReservation=0,
                RestartPolicy={'Name': 'no', 'MaximumRetryCount': 0}, SecurityOpt=s['security_opt'],
                LogConfig={'Type': 'local', 'Config': s['logging']['options']}, NetworkMode=self.plan['networks'][s['networks'][0]]['name'],
                PidMode='', UTSMode='', IpcMode='private', UsernsMode='', CgroupnsMode='private', Runtime='runc', OomKillDisable=None,
                MaskedPaths=['/proc/acpi','/proc/kcore','/proc/keys','/proc/timer_list','/sys/firmware'],
                ReadonlyPaths=['/proc/bus','/proc/fs','/proc/irq','/proc/sys','/proc/sysrq-trigger'], Mounts=[])
            mounts = []
            for m in s['volumes']:
                src = m['source'] if m['type'] == 'bind' else self.plan['volumes'][m['source']]['name']
                host['Mounts'].append(dict(Type=m['type'], Source=src, Target=m['target'], ReadOnly=m.get('read_only', False)))
                actual = dict(Type=m['type'], Source=src, Destination=m['target'], RW=not m.get('read_only', False))
                if m['type'] == 'volume':
                    vol = self.objects['volume', src]
                    actual.update(Source=vol['Mountpoint'], Name=src, Driver='local')
                else:
                    actual['Propagation'] = 'rprivate'
                mounts.append(actual)
            ns = {}
            for nr in s['networks']:
                net = self.objects['network', self.state['resources']['network'][nr]]
                ns[net['Name']] = dict(NetworkID=net['Id'], IPAddress='172.25.0.2', IPPrefixLen=16, EndpointID=cid,
                    Aliases=[role], DNSNames=[s['container_name'], role, cid[:12]], IPAMConfig=None)
                net['Containers'][cid] = dict(Name=s['container_name'], IPv4Address='172.25.0.2/16', EndpointID=cid)
            self.objects['container', cid] = dict(Id=cid, Name='/' + s['container_name'], Image=s['image'], Config=config,
                HostConfig=host, Mounts=mounts, NetworkSettings={'Networks': ns, 'Ports': {}}, RestartCount=0,
                State=dict(Status='running', Running=True, Paused=False, Restarting=False, OOMKilled=False, Dead=False,
                    Pid=123, ExitCode=0, Error='', StartedAt='2026-10-22T00:00:00Z', FinishedAt='0001-01-01T00:00:00Z'))
        self.inspect_count = 0
        self.hook = None

    def lease(self):
        return True

    def inspect(self, kind, identifier):
        self.calls.append(('inspect', kind, identifier))
        self.inspect_count += 1
        if self.hook:
            self.hook(self, kind, identifier)
        return copy.deepcopy(self.objects[kind, identifier])

    def docker(self, args, **kw):
        assert args == ['container', 'ls', '--all', '--quiet', '--no-trunc']
        self.calls.append(('list',))
        return ('\n'.join(k[1] for k in self.objects if k[0] == 'container') + '\n').encode()

    def owner(self, role='app-db'):
        return self.objects['container', self.state['resources']['container'][role]]

    def foreign(self, mount=None, mode='none'):
        self.objects['container', 'e' * 64] = dict(Id='e' * 64, Mounts=[] if mount is None else [mount], HostConfig={'NetworkMode': mode})


class StrictBindingTests(unittest.TestCase):
    def check_refuses(self, fixture):
        with self.assertRaisesRegex(B.BindingRefused, '^REVIEW11_LIVE_DATABASE_BINDING_REFUSED$'):
            fixture.binding.binding(fixture.state)

    def test_dual_db_and_both_role_handles(self):
        f = LiveFixture()
        first = f.binding.binding(f.state)
        self.assertEqual(first[0], f.state['resources']['container']['app-db'])
        other = f.binding.binding_role(f.state, 'identity-db')
        self.assertEqual(other[0], f.state['resources']['container']['identity-db'])
        self.assertEqual(first[-1], other[-1])
        self.assertEqual(len(first), 5)

    def test_container_spec_changes_rejected(self):
        changes = [lambda o: o['Config'].update(User='root'), lambda o: o['HostConfig'].update(Privileged=True),
            lambda o: o['State'].update(Restarting=True), lambda o: o['Config']['Labels'].update(unexpected='x'),
            lambda o: o['Mounts'][0].update(Source='/other'), lambda o: o['HostConfig']['Mounts'][0].update(ReadOnly=True),
            lambda o: o['Config']['Env'].append('SECRET=synthetic'), lambda o: o['NetworkSettings']['Networks'].clear()]
        for role in B.ROLES:
            for change in changes:
                with self.subTest(role=role, change=change):
                    f = LiveFixture(); change(f.owner(role)); self.check_refuses(f)

    def test_volume_provenance_and_alias_refused(self):
        for change in (lambda v: v.update(Driver='nfs'), lambda v: v.update(Options={'device': '/other'}),
                       lambda v: v.update(Labels={}), lambda v: v.update(Mountpoint='/var/../data')):
            f = LiveFixture(); change(f.objects['volume', f.state['resources']['volume']['identity-db']]); self.check_refuses(f)

    def test_foreign_rw_overlap_and_namespace(self):
        for kind, suffix in (('volume',''), ('bind','/sub'), ('bind','/..')):
            f = LiveFixture(); vol = f.objects['volume', f.state['resources']['volume']['app-db']]
            p = str(Path(vol['Mountpoint']).parent).replace('\\','/') if suffix == '/..' else vol['Mountpoint'] + suffix
            f.foreign(dict(Type=kind, Source=p, Destination='/data', RW=True)); self.check_refuses(f)
        f = LiveFixture(); f.foreign(mode='container:' + f.state['resources']['container']['identity-db'][:12]); self.check_refuses(f)

    def test_unrelated_tmpfs_and_readonly_mount_allowed(self):
        for mount in (dict(Type='tmpfs', Source='', Destination='/tmp', RW=True),
                      dict(Type='bind', Source='/tmp/test', Destination='/data', RW=False)):
            f = LiveFixture(); f.foreign(mount); self.assertEqual(len(f.binding.binding(f.state)), 5)

    def test_metadata_drift_and_inventory_drift_refused(self):
        f = LiveFixture()
        def drift(f, kind, identifier):
            if f.inspect_count > 8:
                f.owner('identity-db')['RestartCount'] = 1
        f.hook = drift; self.check_refuses(f)
        f = LiveFixture()
        original = f.C.docker
        calls = []
        def change(args, **kw):
            calls.append(1)
            if len(calls) == 2:
                f.foreign()
            return original(args, **kw)
        f.C.docker = change; self.check_refuses(f)

    def test_source_state_and_interrupts_refused_without_private_text(self):
        f = LiveFixture(); f.files['runtime/linux-docker.py'] += b'\n#changed'; self.check_refuses(f)
        f = LiveFixture(); f.state['pending'] = {'kind': 'container', 'role': 'api'}; self.check_refuses(f)
        for e in (SystemExit('synthetic-private'), KeyboardInterrupt('synthetic-private')):
            f = LiveFixture()
            def stop(*a, **k):
                raise e
            f.C.inspect = stop
            self.check_refuses(f)


HostClass = H.host_class(types.SimpleNamespace(Switch=object))


def bare_host():
    h = HostClass.__new__(HostClass)
    h.lease = lambda: True
    h.guard = lambda *args: True
    h.calls = []
    h.C = types.SimpleNamespace(command=lambda args, **kw: h.calls.append(args) or b'')
    return h


class HostBoundaryTests(unittest.TestCase):
    def test_constructor_composes_real_public_state_unit_health_sources(self):
        names = ['designer-orders/maintenance-state-transition.py','mobile-candidate/session-review-unit-switch.py',
            'mobile-candidate/session-review-runtime-binding.py','mobile-candidate/session-review-transition-worker.py',
            'mobile-candidate/session-review-transition-channel.py','mobile-candidate/session-review-host.py',
            'mobile-candidate/session-review-health.py','mobile-candidate/session-review-database.py',
            'designer-workspace/rollout-switch.py']
        libraries = {name:(OPS/name).read_bytes().replace(b'\r\n',b'\n') for name in names}
        old_template = source('linux-runtime-template.json')
        new = json.loads(old_template); new['fixtureRevision'] = 2
        new_template = json.dumps(new).encode()
        pins = [H.sha(old_template), H.sha(new_template)]
        rows = []
        for pin, raw in zip(pins,(old_template,new_template)):
            runtime = source('linux-runtime.py')
            import re
            runtime = re.sub(rb'TEMPLATE_SHA256 = "[a-f0-9]{64}"',('TEMPLATE_SHA256 = "'+pin+'"').encode(),runtime,count=1)
            rows.append({'ai-deployment-manifest.json':json.dumps({'newTemplateSha256':pin}).encode(),
                'runtime/linux-runtime-template.json':raw,'runtime/linux-runtime.py':runtime,'runtime/linux-state.py':source('linux-state.py'),
                'runtime/linux-admission.py':b'from pathlib import Path\nDIRECTORY=Path(__file__).parents[1]/"admission"\n'})
        prepared=types.SimpleNamespace(parent_files=rows[0],expected_files=rows[1],recheck=lambda: True)
        C=types.SimpleNamespace(PRIVATE=Path(H.PRIVATE))
        lease=types.SimpleNamespace(C=C,recheck=lambda: True,progress=object())
        with patch.dict(sys.modules,{'pwd':types.ModuleType('pwd')}), patch.multiple(H,PARENT=H.sha(rows[0]['ai-deployment-manifest.json']),
            OLD_TEMPLATE=pins[0],NEW_TEMPLATE=pins[1]):
            base = H.module('actual_management_base',(OPS/'management/switch-management-login-runtime.py').read_bytes(),'/public/base.py')
            host = H.host_class(base)(C,prepared,libraries,lease)
        self.assertEqual(host.reader.states['before'].RUNTIME.TEMPLATE_SHA256,pins[0])
        self.assertEqual(host.reader.states['after'].RUNTIME.TEMPLATE_SHA256,pins[1])
        self.assertEqual(host.health_module.AUTHORITY,H.AUTHORITY)
        self.assertEqual(host.gates['after'].DIRECTORY,Path(H.AFTER)/'admission')
        self.assertIn('RESERVE = 3600',host.tls_program)
        self.assertNotIn('RESERVE = 1800',host.tls_program)

    def test_guard_expiry_rollback_cleanup_and_poison(self):
        h = bare_host(); h._last_clock = 10; h.deadline_ns = 100; h.cleanup_mode = False
        h.actions = h.actionlog = types.SimpleNamespace(recheck=lambda: True)
        with patch.object(H.time, 'monotonic_ns', return_value=20):
            self.assertTrue(HostClass.guard(h, 'start'))
        for now in (19, 100):
            with patch.object(H.time, 'monotonic_ns', return_value=now), self.assertRaises(H.HostRefused):
                HostClass.guard(h, 'start')
        h.cleanup_mode = True; h._last_clock = 100
        with patch.object(H.time, 'monotonic_ns', return_value=200):
            self.assertTrue(HostClass.guard(h, 'stop'))
            for operation in ('start', 'open'):
                with self.assertRaises(H.HostRefused): HostClass.guard(h, operation)
        h.actions.recheck = lambda: False
        with patch.object(H.time, 'monotonic_ns', return_value=201), self.assertRaises(H.HostRefused):
            HostClass.guard(h, 'stop')

    def test_actual_credential_parser_and_bound_frames(self):
        h = bare_host(); h.execution_id = 'c' * 32
        names = ('CANDIDATE_APP_DB_PASSWORD', 'CANDIDATE_IDENTITY_DB_PASSWORD', 'CANDIDATE_A_PASSWORD', 'CANDIDATE_B_PASSWORD')
        fixture = dict(format='ido-linux-runtime-credentials-v1', executionId=H.ID,
                       secrets={name: str(i+1)*64 for i, name in enumerate(names)})
        h.prepared = types.SimpleNamespace(parent_files={'runtime/linux-credentials.py': source('linux-credentials.py')})
        h.C.read = lambda *a, **k: b'synthetic-cipher'
        h.C.systemd_secret = lambda *a: json.dumps(fixture).encode()
        self.assertTrue(h.preflight_credentials())
        secret = h.credentials()
        self.assertEqual(secret.execution_id, h.execution_id)
        self.assertEqual(secret.frame('app-db'), bytearray(b'1'*64+b'\n'))
        self.assertEqual(secret.frame('identity-db'), bytearray(b'2'*64+b'\n'))
        with self.assertRaises(H.HostRefused): secret.frame('identity')
        secret.close()
        with self.assertRaises(Exception): secret.frame('app-db')
        fixture['executionId'] = 'f' * 32
        with self.assertRaisesRegex(H.HostRefused, '^REVIEW11_HOST_CREDENTIAL_REFUSED$'): h.credentials()

    def test_https_fixed_tls_origin_and_bounded_body(self):
        h = bare_host(); calls = []; replies = [b'{}']
        class Connection:
            def __init__(self, host, **kw): calls.append(('tls',host,kw['context'].check_hostname))
            def request(self, method, path, headers): calls.append((method,path,headers))
            def getresponse(self): return types.SimpleNamespace(status=200, read=lambda n: replies[0][:n])
            def close(self): calls.append(('close',))
        h.health_module = types.SimpleNamespace(LocalHTTPS=Connection)
        self.assertEqual(h.https('GET','/api/health'), (200,b'{}'))
        self.assertEqual(calls[0], ('tls','staging.fcztcx.com',True))
        self.assertEqual(calls[1][1], '/mobile-candidate/app-api/api/health')
        self.assertEqual(calls[-1], ('close',))
        for method,path in (('POST','/api/health'), ('GET','/api/payment')):
            with self.assertRaises(H.HostRefused): h.https(method,path)
        replies[0] = b'x' * 9
        with self.assertRaises(H.HostRefused): h.https('GET','/api/health',limit=8)
        self.assertEqual(calls[-1], ('close',))

    def test_startup_tls_drift_rejected(self):
        h = bare_host(); h.verify_delivery = lambda: None; h.tls_program = 'synthetic fixed program'
        proof = dict(status='startup-tls-verified', runtimes=[H.BEFORE,H.AFTER], authoritySha256=H.AUTHORITY,
                     minimumRemainingSeconds=604800, operationReserveSeconds=3600, certificateSha256='a'*64)
        h.C.command = lambda *a, **k: json.dumps(proof).encode()
        self.assertEqual(h.verify_startup_tls(), proof)
        proof['certificateSha256'] = 'b'*64
        with self.assertRaises(H.HostRefused): h.verify_startup_tls()

    def test_source_and_legacy_dispatch_refused(self):
        h = bare_host(); h.sources = {'module.py': b'value=1'}; h.source_pins = {'module.py': H.sha(b'value=1')}
        self.assertEqual(h.module('module.py').value,1)
        h.sources['module.py'] = b'value=2'
        with self.assertRaises(H.HostRefused): h.module('module.py')
        for method in (h.start,h.apply,h.reopen,h.restore_old):
            with self.assertRaises(H.HostRefused): method()

    def test_emergency_stop_only_known_units_and_no_restart(self):
        h = bare_host(); h.cleanup_mode = True
        h.gates = {'before': types.SimpleNamespace(verify=lambda: False), 'after': types.SimpleNamespace(verify=lambda: False)}
        h.units = types.SimpleNamespace(UNITS=('synthetic-main.service','synthetic-recovery.service'))
        h.runtime_component = types.SimpleNamespace(RETENTION='synthetic-new-retention',_asset_present=lambda p: True)
        h._emergency_runtime_binding = lambda: True
        count = []
        def states():
            count.append(1)
            return {(name,kind): dict(LoadState='loaded',ActiveState='active' if len(count)==1 else 'inactive',
                MainPID='0',ControlPID='0') for name in (H.RETENTION,h.runtime_component.RETENTION) for kind in ('service','timer')}
        h._emergency_retention_binding = states
        h.health = types.SimpleNamespace(verify_all_stopped=lambda: True)
        self.assertTrue(h.emergency_stop())
        self.assertTrue(all(c[1] in ('disable','stop') for c in h.calls))
        self.assertEqual(h.calls[-1], ['/usr/bin/systemctl','stop',*h.units.UNITS])
        h.calls.clear(); h.cleanup_mode = False
        with self.assertRaises(H.HostRefused): h.emergency_stop()
        self.assertEqual(h.calls,[])
        h.cleanup_mode = True; h.gates['after'].verify = lambda: True
        with self.assertRaises(H.HostRefused): h.emergency_stop()
        self.assertEqual(h.calls,[])


class LoaderTests(unittest.TestCase):
    def fixture(self, action, fail=False):
        calls = []
        common_raw = b"TemporaryDirectory(prefix='ido-ai-docker-', dir='/run')"
        sources = {name: name.encode() for name in L.NAMES.values()}
        sources.update({'deployment-common.py': common_raw, 'derive-runtime.py': b'derive', 'library/management/switch-management-login-runtime.py': b'base'})
        C = types.SimpleNamespace(read=lambda path,*a,**kw: common_raw if str(path).endswith('deployment-common.py') else b'entry')
        lease = types.SimpleNamespace(close=lambda: calls.append('lease-close'))
        prepared = types.SimpleNamespace(parent_files={'operations/deployment-common.py':common_raw})
        host = types.SimpleNamespace()
        statuses = {'preflight-review11':'creation-review11-controller-preflight-passed',
            'switch-review11':'creation-review11-runtime-switched-retention-enabled', 'retention-review11':'creation-review11-retention-complete'}
        def outcome():
            calls.append(action)
            if fail: raise SystemExit('synthetic-private')
            return {'status': statuses[action]}
        class Controller:
            def __init__(self,*a): calls.append('controller')
            def preflight(self): return outcome()
            def run(self): return outcome()
            def close(self): calls.append('controller-close')
        class Snapshot:
            def __init__(self,*a): calls.append('snapshot')
            def close(self): calls.append('snapshot-close')
        runtime = types.SimpleNamespace(prepare=lambda *a: prepared,daily_run=lambda *a: outcome(),live_database_catalog=lambda *a: True)
        modules = {key: types.SimpleNamespace() for key in L.NAMES}
        modules.update(host=types.SimpleNamespace(target=lambda: calls.append('target'), BEFORE=H.BEFORE,
            DeploymentLease=lambda *a,**kw: calls.append(('lease',kw)) or lease,host_class=lambda base: lambda *a: host),
            runtime=runtime, preview=types.SimpleNamespace(Snapshot=Snapshot), controller=types.SimpleNamespace(Controller=Controller),
            observation=types.SimpleNamespace(load_v4=lambda raw: ({'base-v2.py':b'base'},None,None)),
            live_binding=types.SimpleNamespace(StrictDatabaseBinding=lambda host: 'live-bound'),common=C,historical_selection=object())
        fakepwd = types.SimpleNamespace(getpwnam=lambda name: types.SimpleNamespace(pw_uid=1000,pw_dir='/home/ecs-user'))
        stack = contextlib.ExitStack()
        stack.enter_context(patch.object(L,'PACK',{'toolCommit':'a'*40,'libraryNames':['library/management/switch-management-login-runtime.py']}))
        stack.enter_context(patch.object(L,'COMMON_SHA',L.sha(common_raw)))
        stack.enter_context(patch.object(L,'payload',return_value=sources))
        stack.enter_context(patch.object(L,'load',side_effect=lambda name,*a,**kw: modules[name]))
        stack.enter_context(patch.object(L,'DailyFiles',side_effect=lambda *a: calls.append('daily-files') or prepared))
        stack.enter_context(patch.dict(sys.modules,{'pwd':fakepwd}))
        return stack,calls,host

    def test_each_entry_status_success_and_local_handles_close(self):
        for action in ('preflight-review11','switch-review11','retention-review11'):
            with self.subTest(action=action):
                stack,calls,host = self.fixture(action)
                with stack, contextlib.redirect_stdout(io.StringIO()): code = L.main(action)
                self.assertEqual(code,0); self.assertEqual(calls[-1],'lease-close')
                self.assertEqual(host.db,'live-bound')
                if action=='retention-review11':
                    self.assertIn('daily-files',calls); self.assertNotIn('snapshot',calls); self.assertNotIn('controller',calls)
                else:
                    self.assertEqual(calls[-3:],['controller-close','snapshot-close','lease-close'])

    def test_systemexit_still_closes_handles_and_cli_masks_text(self):
        stack,calls,_ = self.fixture('switch-review11',fail=True)
        with stack, self.assertRaises(SystemExit): L.main('switch-review11')
        self.assertEqual(calls[-3:],['controller-close','snapshot-close','lease-close'])
        tree = ast.parse((HERE/'run-controller-template.py').read_bytes())
        block = tree.body[-1]
        def fail(action): raise SystemExit('synthetic-private')
        ns = {'__name__':'__main__','sys':types.SimpleNamespace(argv=['entry','switch-review11']),
              'main':fail,'require':L.require,'json':json}
        output=io.StringIO()
        with contextlib.redirect_stdout(output), self.assertRaises(SystemExit) as e:
            exec(compile(ast.Module(body=[block],type_ignores=[]),'<actual-cli-boundary>','exec'),ns)
        self.assertEqual(e.exception.code,1)
        self.assertNotIn('synthetic-private',output.getvalue())
        self.assertEqual(json.loads(output.getvalue())['code'],'REVIEW11_CONTROLLER_ENTRY_FAILED')


@unittest.skipUnless(sys.platform == 'linux' and os.geteuid() == 0, 'actual Linux root fd/flock contract')
class ActualLeaseTests(unittest.TestCase):
    @staticmethod
    def common():
        outer = gzip.decompress(Path('/public-common.gz').read_bytes())
        def values(raw):
            return {n.targets[0].id:ast.literal_eval(n.value) for n in ast.parse(raw).body
                    if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name)
                    and isinstance(n.value,(ast.Constant,ast.Dict))}
        fields=values(outer); pack=json.loads(gzip.decompress(base64.b85decode(fields['BUNDLE'])))
        raw=base64.b64decode(pack['files']['deployment-common.py'])
        assert H.sha(raw)==L.COMMON_SHA
        return H.module('actual_public_common',raw,'/public-common.py')

    @contextlib.contextmanager
    def fixture(self):
        C=self.common()
        with tempfile.TemporaryDirectory(prefix='r11-lease-',dir='/root') as folder:
            C.PRIVATE=Path(folder); C.target=lambda: None
            raw=json.dumps(dict(format='ido-ai-deployment-progress-v1',executionId=H.ID,
                manifestSha256='a'*64,revision=289,phase='opened')).encode()
            (C.PRIVATE/'progress.json').write_bytes(raw); os.chmod(C.PRIVATE/'progress.json',0o600)
            (C.PRIVATE/'lock').touch(mode=0o600)
            with patch.object(H,'PRIVATE',folder): yield C

    def test_real_common_progress_lock_and_inode_pid_recheck(self):
        import fcntl
        with self.fixture() as C:
            lease=H.DeploymentLease(C)
            try:
                self.assertTrue(lease.recheck())
                other=os.open(C.PRIVATE/'lock',os.O_RDWR)
                try:
                    with self.assertRaises(BlockingIOError): fcntl.flock(other,fcntl.LOCK_EX|fcntl.LOCK_NB)
                finally: os.close(other)
                with patch.object(H.os,'getpid',return_value=os.getpid()+1), self.assertRaises(H.HostRefused): lease.recheck()
                os.rename(C.PRIVATE/'lock',C.PRIVATE/'original-lock'); (C.PRIVATE/'lock').touch(mode=0o600)
                with self.assertRaises(H.HostRefused): lease.recheck()
            finally: lease.close()
            self.assertIsNone(lease.progress.fd)

    def test_daily_handoff_waits_existing_fd_and_closes_on_timeout(self):
        import fcntl
        with self.fixture() as C:
            original=os.open(C.PRIVATE/'lock',os.O_RDWR)
            fcntl.flock(original,fcntl.LOCK_EX|fcntl.LOCK_NB)
            timer=threading.Timer(0.02,lambda: fcntl.flock(original,fcntl.LOCK_UN));timer.start()
            lease=None
            try:
                lease=H.DeploymentLease(C,wait_for_handoff=True)
                self.assertTrue(lease.recheck())
            finally:
                timer.join(); os.close(original)
                if lease: lease.close()
            original=os.open(C.PRIVATE/'lock',os.O_RDWR);fcntl.flock(original,fcntl.LOCK_EX|fcntl.LOCK_NB)
            times=iter((0,20_000_000_000,40_000_000_000))
            try:
                with patch.object(H.time,'monotonic_ns',side_effect=lambda:next(times)),patch.object(H.time,'sleep'),self.assertRaisesRegex(H.HostRefused,'HANDOFF_LOCK'):
                    H.DeploymentLease(C,wait_for_handoff=True)
            finally: os.close(original)
            lease=H.DeploymentLease(C,wait_for_handoff=True);self.assertTrue(lease.recheck());lease.close()


if __name__ == '__main__':
    unittest.main()
