"""Sealed v2 + original collector, synthetic host I/O, real local child pipes only."""
import ast
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
OPS = Path(os.environ.get('DIAGNOSTIC_TEST_OPS', '/repo/ops/review11'))
SEALED = Path(os.environ.get('DIAGNOSTIC_TEST_SEALED', '/sealed.py'))
sys.path.insert(0, str(OPS))
import test_process_entry_integration as integration

SPEC = importlib.util.spec_from_file_location('diagnostic', HERE / 'diagnose-process-classifier.py')
D = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(D)
REAL_POPEN = subprocess.Popen
PRIVATE = 'PRIVATE_RECORD_OR_EXCEPTION_MUST_NOT_ESCAPE'


def messages(raw):
    result = []
    decoder = json.JSONDecoder()
    while raw.strip():
        raw = raw.lstrip()
        value, count = decoder.raw_decode(raw)
        result.append(value)
        raw = raw[count:]
    return result


def entry():
    raw = SEALED.read_bytes()
    if len(raw) != D.SIZE or hashlib.sha256(raw).hexdigest() != D.SHA:
        raise AssertionError('fixed sealed v2 changed')
    value = {'__name__': 'diagnostic_fixture'}
    exec(compile(raw, 'sealed-fixture', 'exec'), value)
    return value


class Host(integration.FakeHost):
    def __init__(self, case):
        super().__init__(case)
        self.state_observations = 0

    def run(self, guard, args, data=b'', timeout=20, limit=131072):
        if args[0] == 'create' and (self.case == 'create-failure' or
                                  self.case == 'second-create-failure' and self.created):
            raise ValueError('REVIEW11_DATABASE_COMMAND_FAILED')
        if args[0] == 'inspect' and args[-1] in self.created and '.State.ExitCode' in args[-2]:
            self.state_observations += 1
            value = dict(self.created[args[-1]])
            value.pop('mode')
            value.update(exitCode=7, oomKilled=False, running=False, status='exited',
                         private=PRIVATE)
            if self.case == 'state-mismatch':
                value['id'] = 'f' * 64
            return self.namespace['canonical'](value)
        return super().run(guard, args, data=data, timeout=timeout, limit=limit)


class DiagnosticTests(unittest.TestCase):
    def execute(self, case='success', pipe_output=None, pipe_code=7):
        value, host = entry(), Host(case)
        original_module = value['module']

        def module(raw, name):
            loaded = original_module(raw, name)
            if name == 'review11_gates':
                original_load = loaded.load_base
                loaded.load_base = lambda source: host.install(original_load(source))
            return loaded

        value['module'] = module
        children = []

        def local_child(args, **kwargs):
            self.assertEqual(args[-4:-1], ['start', '--attach', '--interactive'])
            self.assertEqual(kwargs['stderr'], subprocess.DEVNULL)
            # Only a local isolated Python process substitutes for Docker's start pipe.
            source = ('import sys; sys.stdin.buffer.read(); '
                      f'sys.stderr.write({PRIVATE!r}); sys.stdout.write({pipe_output!r}); '
                      f'sys.exit({pipe_code})')
            if pipe_output == 'EXTRACT_SUCCESS':
                source = ('import sys,json,hashlib; packet=json.load(sys.stdin); '
                          "digest=hashlib.sha256(json.dumps(packet['payload']['snapshot'],ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest(); "
                          "print(json.dumps({'format':'ido-review11-private-zone-inputs-v1','snapshotSha256':digest,'zoneInputs':[],'internalPipeOnly':True,'rolloutReady':False}))")
            child = REAL_POPEN([sys.executable, '-I', '-B', '-c', source], **kwargs)
            children.append(child)
            return child

        def main():
            namespace = value['configure'](value['PACK'])
            transport = sys.modules['review11_transport']
            namespace['Snapshot'] = lambda: contextlib.nullcontext(host.guard)
            if case == 'initial-failure':
                def bad_bounded(self, snapshot):
                    raise transport.TransportRefused('REVIEW11_PROCESS_TRANSPORT_INPUT_LIMIT_OR_SHAPE')
                transport.WorkerTransport.bounded = bad_bounded
            if pipe_output is None:
                transport.bounded_start = host.bounded_start
                return namespace['main']()
            # The host fixture has no real Docker config directory. Its guard is
            # synthetic; retain guard verification while exercising the real pipe.
            namespace['no_config'] = lambda guard: guard.verify()
            with patch.object(transport.subprocess, 'Popen', side_effect=local_child):
                return namespace['main']()

        value['main'] = main
        output = io.StringIO()
        with patch('sys.argv', ['check']), patch('socket.gethostname', return_value='ido-staging-app-01'), contextlib.redirect_stdout(output):
            returned = D.diagnose(value)
        self.assertNotIn(PRIVATE, output.getvalue())
        self.assertTrue(all(child.poll() is not None for child in children))
        parsed = messages(output.getvalue())
        self.assertEqual(parsed[-1]['entryReturnCode'], returned)
        self.assertFalse(parsed[-1]['rolloutReady'])
        return returned, parsed, host

    def test_success_keeps_original_receipt_and_three_modes(self):
        returned, parsed, host = self.execute()
        self.assertEqual(returned, 0)
        self.assertEqual(parsed[0]['status'], 'creation-review11-process-database-observed')
        self.assertEqual(parsed[-1]['completedModes'], list(D.MODES))
        self.assertTrue(parsed[-1]['classificationReturned'])
        self.assertEqual(parsed[-1]['createCommandsSucceeded'], 3)
        self.assertEqual(parsed[-1]['removeCommandsSucceeded'], 3)
        self.assertEqual(set(host.created), set(host.removed))

    def test_node_result_failure_retains_nonzero_and_cleanup(self):
        returned, parsed, host = self.execute('node-proof')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_PROCESS_CLASSIFIER_FAILED')
        self.assertEqual(parsed[-1]['phase'], 'node')
        self.assertEqual(parsed[-1]['transportCode'], 'REVIEW11_PROCESS_TRANSPORT_NODE_RESULT')
        self.assertEqual(parsed[-1]['completedModes'], ['extract-zones', 'node'])
        self.assertEqual(set(host.created), set(host.removed))

    def test_cleanup_uncertainty_still_blocks(self):
        returned, parsed, host = self.execute('cleanup')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[-1]['transportCode'], 'REVIEW11_PROCESS_TRANSPORT_CLEANUP_UNCONFIRMED')
        self.assertEqual(parsed[-1]['phase'], 'extract-zones')
        self.assertEqual(len(host.removed), 1)

    def test_create_error_is_safe_and_does_not_start_or_remove(self):
        returned, parsed, host = self.execute('create-failure')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[-1]['dockerFailure'], {'operation':'create', 'code':'REVIEW11_DATABASE_COMMAND_FAILED'})
        self.assertEqual(parsed[-1]['transportCode'], 'REVIEW11_PROCESS_TRANSPORT_COMMAND_FAILED')
        self.assertFalse(host.created or host.started or host.removed)

    def test_initial_failure_is_distinct_before_any_container(self):
        returned, parsed, host = self.execute('initial-failure')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[-1]['phase'], 'initial-validation')
        self.assertEqual(parsed[-1]['transportCode'], 'REVIEW11_PROCESS_TRANSPORT_INPUT_LIMIT_OR_SHAPE')
        self.assertFalse(host.created or host.started or host.removed)

    def test_projection_failure_keeps_old_detail_and_skips_classifier(self):
        returned, parsed, host = self.execute('projection-refused')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_PROCESS_PROJECTION_REFUSED')
        self.assertEqual(parsed[1]['status'], 'creation-review11-process-projection-refusal-detail')
        self.assertFalse(parsed[-1]['classifierEntered'])
        self.assertFalse(host.created or host.started or host.removed)

    def test_real_nonzero_child_reports_only_whitelisted_details_and_cleans(self):
        raw = json.dumps({'status':'refused', 'code':'REVIEW11_TRANSPORT_BOOTSTRAP',
                          'workerCode':'REVIEW11_PROCESS_WORKER_DEPENDENCY_VERSION',
                          'stage':'classify', 'exceptionKind':'WorkerRefused', 'private':PRIVATE})
        returned, parsed, host = self.execute(pipe_output=raw)
        detail = parsed[-1]
        self.assertEqual(returned, 1)
        self.assertEqual(detail['workerExitCode'], 7)
        self.assertEqual(detail['workerFailure']['workerCode'], 'REVIEW11_PROCESS_WORKER_DEPENDENCY_VERSION')
        self.assertEqual(detail['workerFailure']['stage'], 'classify')
        self.assertEqual(detail['transportCode'], 'REVIEW11_PROCESS_TRANSPORT_WORKER_FAILED')
        self.assertEqual(detail['workerStartAttempts'], 1)
        self.assertTrue(detail['workerState']['observed'])
        self.assertEqual(detail['workerState']['exitCode'], 7)
        self.assertFalse(detail['workerState']['oomKilled'])
        self.assertEqual(set(host.created), set(host.removed))

    def test_worker_state_wrong_identity_is_not_claimed_observed(self):
        returned, parsed, host = self.execute('state-mismatch', pipe_output=PRIVATE)
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[-1]['workerState'], {'observed':False})
        self.assertEqual(set(host.created), set(host.removed))

    def test_next_stage_does_not_reuse_previous_worker_state(self):
        returned, parsed, host = self.execute('second-create-failure', pipe_output='EXTRACT_SUCCESS')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[-1]['phase'], 'node')
        self.assertEqual(parsed[-1]['completedModes'], ['extract-zones'])
        for name in ('workerExitCode','workerStdoutBytes','workerFailure','workerState','packetBytes','workerElapsedMs'):
            self.assertNotIn(name, parsed[-1])
        self.assertEqual(parsed[-1]['workerStartAttempts'], 1)
        self.assertEqual(set(host.created), set(host.removed))

    def test_nonjson_worker_output_never_leaks(self):
        returned, parsed, host = self.execute(pipe_output=PRIVATE)
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[-1]['workerFailure'], {'code':'UNAVAILABLE'})
        self.assertEqual(set(host.created), set(host.removed))

    def test_unknown_worker_fields_replaced_not_echoed(self):
        raw = json.dumps({'status':'refused', 'code':'REVIEW11_TRANSPORT_BOOTSTRAP',
                          'workerCode':PRIVATE, 'stage':PRIVATE, 'exceptionKind':PRIVATE,
                          'osCode':PRIVATE})
        returned, parsed, host = self.execute(pipe_output=raw)
        self.assertEqual(returned, 1)
        self.assertEqual(set(parsed[-1]['workerFailure'].values()), {'REVIEW11_TRANSPORT_BOOTSTRAP','OTHER'})
        self.assertEqual(set(host.created), set(host.removed))

    def test_code_does_not_stringify_exceptions_or_accept_substrings(self):
        class PrivateError(Exception):
            def __str__(self):
                raise AssertionError('must not stringify')
        self.assertEqual(D.code(PrivateError(PRIVATE), D.TRANSPORT_CODES), 'OTHER')
        self.assertEqual(D.code(PrivateError(D.TRANSPORT_CODES[0], PRIVATE), D.TRANSPORT_CODES), 'OTHER')
        self.assertEqual(D.code(PrivateError(D.TRANSPORT_CODES[0]), D.TRANSPORT_CODES), D.TRANSPORT_CODES[0])

    def test_python_bootstraps_compile_and_unrecognised_shapes_stop(self):
        value = entry()
        value['configure'](value['PACK'])
        transport = sys.modules['review11_transport']
        py, js = D.bootstraps(transport)
        for mode in ('extract-zones','scan'):
            ast.parse(py.replace('__PINS__', '{}').replace('__MODE__', repr(mode)))
        self.assertIn('process.exitCode=1', js)
        self.assertIn('size>33554432', js)
        self.assertIn('len(raw)<=25165824', py)
        self.assertNotIn('console.error', js)
        with patch.object(transport, 'PYTHON_BOOTSTRAP', transport.PYTHON_BOOTSTRAP + '\ntry:\n'):
            with self.assertRaisesRegex(ValueError, 'DIAGNOSTIC_SOURCE_SHAPE'):
                D.bootstraps(transport)

    def test_python_bootstrap_payload_error_is_bounded_and_keeps_exit_one(self):
        value = entry()
        value['configure'](value['PACK'])
        transport = sys.modules['review11_transport']
        py, _ = D.bootstraps(transport)
        py = py.replace('__PINS__', '{}').replace('__MODE__', repr('extract-zones'))
        result = subprocess.run([sys.executable, '-I', '-B', '-c', py],
                                input=PRIVATE.encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                timeout=10, check=False)
        self.assertEqual(result.returncode, 1)
        self.assertNotIn(PRIVATE.encode(), result.stdout + result.stderr)
        parsed = json.loads(result.stdout)
        self.assertEqual(parsed['stage'], 'payload')
        self.assertEqual(parsed['workerCode'], 'OTHER')


if __name__ == '__main__':
    unittest.main(verbosity=2)
