"""Actual Linux memfd/JSON orchestration tests with clearly synthetic phase modules."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('combined_builder', HERE / 'prepare-command.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
RAW = (HERE / 'combined-sealed.py').read_bytes()
SECRET = 'SYNTHETIC_PHASE_SECRET_MUST_NOT_ESCAPE'


def image_source(supported=True, failure=None, noise=False, oversized=False):
    value = dict(format='ido-launch0149-host-image-audit-v1', status='host-image-metadata-observed' if supported else 'host-image-metadata-refused',
        metadataSupported=supported, baselineAuthenticated=True, liveImagesVerified=False,
        liveImageBindingsVerified=True, imageMetadataVerified=True, imageContentsVerified=False,
        buildReady=False, deploymentReady=False, servicesChanged=False, databaseWrites=0,
        baselineBindings={'templateSha256':'a'*64,'manifestSha256':'b'*64},
        blockers=[] if supported else [dict(scope='engine', code='AUDIT_STORAGE_UNSUPPORTED')], synthetic=True)
    lines = ["import os,sys", "class Refused(ValueError): pass", "def embedded_authenticator():", " return lambda: {'synthetic':True}",
        "def audit(authenticate):", " assert sys.argv[1:]==['collect'] and authenticate()=={'synthetic':True}"]
    if noise:
        lines.extend([" os.write(1," + repr(SECRET.encode()) + ")", " os.write(2," + repr(SECRET.encode()) + ")", " print(" + repr(SECRET) + ",file=sys.stderr)"])
    if failure:
        lines.append(' raise ' + failure)
    elif oversized:
        lines.extend([' result=' + repr(value), " result['syntheticPadding']='x'*262144", ' return result'])
    else:
        lines.append(' return ' + repr(value))
    return ('\n'.join(lines) + '\n').encode()


def lifecycle_source(failure=None, noise=False, template_digest='a'*64, manifest_digest='c'*64):
    value = dict(format='ido-launch0149-lifecycle-observation-v1', status='lifecycle-observed',
        unitFilesAuthenticated=False, writerQuiescenceVerified=False, lockAcquired=False,
        deploymentReady=False, servicesChanged=False, databaseWrites=0, coreSnapshotStable=True, synthetic=True,
        ownerState={'value':{'runtimeTemplateSha256':template_digest}}, deploymentProgress={'manifestSha256':manifest_digest})
    lines = ["import os,sys", "class Refusal(Exception): pass", "def collect():", " assert sys.argv[1:]==['collect']"]
    if noise:
        lines.extend([" os.write(2," + repr(SECRET.encode()) + ")", " print(" + repr(SECRET) + ")"])
    lines.append(' raise ' + failure if failure else ' return ' + repr(value))
    return ('\n'.join(lines) + '\n').encode()


def execute(program, arguments=('collect',)):
    return subprocess.run([sys.executable, '-I', '-B', '-', *arguments], input=program.encode(),
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)


class CombinedMemoryTests(unittest.TestCase):
    def report(self, result, code):
        self.assertEqual(result.returncode, code, result.stderr)
        self.assertEqual(result.stderr, b'')
        self.assertEqual(len(result.stdout.splitlines()), 1)
        self.assertLessEqual(len(result.stdout), 262144)
        self.assertNotIn(SECRET.encode(), result.stdout)
        value = json.loads(result.stdout)
        for key in ('buildReady', 'deploymentReady', 'servicesChanged'):
            self.assertIs(value[key], False)
        self.assertEqual(value['databaseWrites'], 0)
        return value

    def test_exact_frozen_artifacts_and_literal_sudo_prefix(self):
        base = (HERE / 'base-command-test-only.txt').read_bytes()
        sudo = (HERE / '06-combined-readonly-command.txt').read_bytes()
        self.assertEqual(base, M.command(RAW).encode())
        self.assertEqual(sudo, b'sudo ' + base)
        self.assertTrue(sudo.startswith(b"sudo python3 -I -B - collect <<'"))
        self.assertNotIn(b'\r', sudo)
        self.assertLess(max(map(len, sudo.splitlines())), 1000)
        metadata = json.loads((HERE / 'command-metadata.json').read_bytes())
        self.assertEqual(metadata['sudoCommand']['sha256'], hashlib.sha256(sudo).hexdigest())
        for role, (name, size, pin) in M.PINS.items():
            raw = (HERE / ('sealed-' + name)).read_bytes()
            self.assertEqual((len(raw), hashlib.sha256(raw).hexdigest()), (size, pin))

    def test_real_frozen_modules_refuse_missing_baseline_before_lifecycle(self):
        # Real frozen code, synthetic root host container with no deployment tree.
        result = subprocess.run(['/bin/sh'], input=(HERE / 'base-command-test-only.txt').read_bytes(),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        value = self.report(result, 1)
        self.assertEqual(value['phases']['image']['code'], 'AUDIT_BASELINE_AUTHENTICATION_FAILED')
        self.assertEqual(value['phases']['lifecycle']['status'], 'not-run')

    def test_synthetic_success_keeps_both_results_and_false_content_claims(self):
        result = execute(M.memory_wrapper(M.combined_source(image_source(), lifecycle_source())))
        value = self.report(result, 0)
        self.assertEqual(value['status'], 'combined-observation-complete')
        self.assertTrue(value['phases']['image']['result']['synthetic'])
        self.assertTrue(value['phases']['lifecycle']['result']['synthetic'])
        self.assertFalse(value['summary']['liveImagesVerified'])
        self.assertFalse(value['summary']['imageContentsVerified'])
        self.assertFalse(value['crossPhaseAtomic'])
        self.assertTrue(value['summary']['crossPhaseBindingValuesMatch'])
        self.assertEqual(value['crossPhaseBlockers'], [])
        for phase in value['phases'].values():
            self.assertLessEqual(phase['startedAt'], phase['completedAt'])

    def test_metadata_blockers_preserve_facts_and_still_collect_lifecycle(self):
        value = self.report(execute(M.memory_wrapper(M.combined_source(image_source(False), lifecycle_source()))), 1)
        self.assertEqual(value['status'], 'combined-observation-with-blockers')
        self.assertFalse(value['summary']['metadataSupported'])
        self.assertEqual(value['phases']['lifecycle']['status'], 'observed')
        self.assertEqual(value['phases']['image']['result']['blockers'][0]['code'], 'AUDIT_STORAGE_UNSUPPORTED')

    def test_runtime_template_mismatch_keeps_both_facts_and_blocks(self):
        lifecycle = lifecycle_source(template_digest='c'*64)
        value = self.report(execute(M.memory_wrapper(M.combined_source(image_source(), lifecycle))), 1)
        self.assertEqual(value['status'], 'combined-observation-with-blockers')
        self.assertEqual(value['crossPhaseBlockers'], ['COMBINED_RUNTIME_TEMPLATE_BINDING_MISMATCH'])
        self.assertFalse(value['crossPhaseBindingComparison']['runtimeTemplateSha256Matches'])
        self.assertTrue(value['crossPhaseBindingComparison']['deploymentProgressManifestFormatValid'])
        self.assertEqual(value['phases']['image']['result']['baselineBindings']['templateSha256'], 'a'*64)
        self.assertEqual(value['phases']['lifecycle']['result']['ownerState']['value']['runtimeTemplateSha256'], 'c'*64)
        self.assertFalse(value['crossPhaseAtomic'])

    def test_original_deployment_manifest_is_separate_from_current_runtime(self):
        lifecycle = lifecycle_source(manifest_digest='c'*64)
        value = self.report(execute(M.memory_wrapper(M.combined_source(image_source(), lifecycle))), 0)
        self.assertEqual(value['status'], 'combined-observation-complete')
        self.assertEqual(value['crossPhaseBlockers'], [])
        comparison = value['crossPhaseBindingComparison']
        self.assertTrue(comparison['runtimeTemplateSha256Matches'])
        self.assertTrue(comparison['deploymentProgressManifestFormatValid'])
        self.assertFalse(comparison['deploymentProgressComparedToCurrentRuntimeManifest'])
        self.assertFalse(comparison['deploymentProgressAuthorityAuthenticated'])
        self.assertEqual(comparison['deploymentProgressManifestScope'], 'original-deployment-lease-not-current-runtime-manifest')
        self.assertEqual(value['phases']['image']['result']['baselineBindings']['manifestSha256'], 'b'*64)
        self.assertEqual(value['phases']['lifecycle']['result']['deploymentProgress']['manifestSha256'], 'c'*64)
        self.assertTrue(value['summary']['crossPhaseBindingValuesMatch'])

    def test_invalid_progress_manifest_blocks_even_with_matching_runtime_template(self):
        lifecycle = lifecycle_source(manifest_digest=None)
        value = self.report(execute(M.memory_wrapper(M.combined_source(image_source(), lifecycle))), 1)
        self.assertEqual(value['status'], 'combined-observation-with-blockers')
        self.assertEqual(value['crossPhaseBlockers'], ['COMBINED_DEPLOYMENT_PROGRESS_MANIFEST_INVALID'])
        self.assertTrue(value['crossPhaseBindingComparison']['runtimeTemplateSha256Matches'])
        self.assertFalse(value['crossPhaseBindingComparison']['deploymentProgressManifestFormatValid'])

    def test_missing_or_invalid_bindings_are_never_equal_success(self):
        for invalid in (None, '', 'not-a-digest'):
            with self.subTest(invalid=invalid):
                lifecycle = lifecycle_source(template_digest=invalid, manifest_digest=invalid)
                value = self.report(execute(M.memory_wrapper(M.combined_source(image_source(), lifecycle))), 1)
                self.assertEqual(len(value['crossPhaseBlockers']), 2)
                self.assertFalse(value['crossPhaseBindingComparison']['bindingValuesMatch'])
                self.assertEqual(value['status'], 'combined-observation-with-blockers')

    def test_baseline_failure_does_not_even_load_lifecycle_module(self):
        image = image_source(failure="Refused('AUDIT_BASELINE_AUTHENTICATION_FAILED')")
        lifecycle = ('raise RuntimeError(' + repr(SECRET) + ')\n').encode()
        value = self.report(execute(M.memory_wrapper(M.combined_source(image, lifecycle))), 1)
        self.assertEqual(value['code'], 'AUDIT_BASELINE_AUTHENTICATION_FAILED')
        self.assertEqual(value['phases']['lifecycle']['status'], 'not-run')

    def test_phase_failure_codes_are_fixed_and_diagnostics_discarded(self):
        for phase in ('image', 'lifecycle'):
            with self.subTest(phase=phase):
                image = image_source(failure='RuntimeError(' + repr(SECRET) + ')' if phase == 'image' else None, noise=True)
                lifecycle = lifecycle_source(failure='RuntimeError(' + repr(SECRET) + ')' if phase == 'lifecycle' else None, noise=True)
                value = self.report(execute(M.memory_wrapper(M.combined_source(image, lifecycle))), 1)
                self.assertEqual(value['code'], 'COMBINED_' + phase.upper() + '_PHASE_FAILED')
                if phase == 'lifecycle':
                    self.assertEqual(value['phases']['image']['status'], 'observed')

    def test_constant_lifecycle_refusal_is_preserved(self):
        lifecycle = lifecycle_source(failure="Refusal('LIFECYCLE_MAIN_CHANGED')")
        value = self.report(execute(M.memory_wrapper(M.combined_source(image_source(), lifecycle))), 1)
        self.assertEqual(value['code'], 'LIFECYCLE_MAIN_CHANGED')

    def test_module_digest_mismatch_refuses_before_phase_execution(self):
        image = image_source()
        raw = M.combined_source(image, lifecycle_source()).replace(hashlib.sha256(image).hexdigest().encode(), b'f' * 64)
        value = self.report(execute(M.memory_wrapper(raw)), 1)
        self.assertEqual(value['code'], 'COMBINED_MODULE_DIGEST_MISMATCH')
        self.assertTrue(all(p['status'] == 'not-run' for p in value['phases'].values()))

    def test_outer_source_hash_and_allocation_failures_are_redacted(self):
        raw = M.combined_source(image_source(), lifecycle_source())
        wrong = M.memory_wrapper(raw).replace(hashlib.sha256(raw).hexdigest(), 'f' * 64)
        value = self.report(execute(wrong), 2)
        self.assertEqual(value['code'], 'COMBINED_SOURCE_DIGEST_MISMATCH')
        prefix = "import os\nos.memfd_create=lambda *a: (_ for _ in ()).throw(RuntimeError('" + SECRET + "'))\n"
        value = self.report(execute(prefix + M.memory_wrapper(raw)), 2)
        self.assertEqual(value['code'], 'COMBINED_MEMORY_RUN_FAILED')

    def test_only_collect_is_allowed(self):
        raw = M.combined_source(image_source(), lifecycle_source())
        for arguments in ((), ('build',), ('collect', '--write'), ('collect', 'other-host')):
            with self.subTest(arguments=arguments):
                value = self.report(execute(M.memory_wrapper(raw), arguments), 2)
                self.assertEqual(value['code'], 'COMBINED_ARGUMENTS')

    def test_root_host_and_memfd_guards_have_no_disk_fallback(self):
        raw = M.combined_source(image_source(), lifecycle_source())
        for prefix, code in [("import socket\nsocket.gethostname=lambda:'wrong-host'\n", 'COMBINED_WRONG_HOST'),
                             ('import os\nos.geteuid=lambda:1000\n', 'COMBINED_WRONG_HOST'),
                             ('import os\ndel os.memfd_create\n', 'COMBINED_LINUX_MEMFD_REQUIRED')]:
            value = self.report(execute(prefix + M.memory_wrapper(raw)), 2)
            self.assertEqual(value['code'], code)

    def test_memfd_contains_exact_payload_and_is_sealed(self):
        raw = b'''import errno,fcntl,hashlib,json,os,sys
from pathlib import Path
assert sys.argv[1:]==['collect']
fd=int(__file__.split('/')[-1])
seals=fcntl.F_SEAL_WRITE|fcntl.F_SEAL_GROW|fcntl.F_SEAL_SHRINK|fcntl.F_SEAL_SEAL
assert fcntl.fcntl(fd,fcntl.F_GET_SEALS)==seals
try:os.write(fd,b'x')
except OSError as error:assert error.errno==errno.EPERM
else:raise AssertionError('unsealed')
value={'syntheticMemfdTest':True,'sha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),'buildReady':False,'deploymentReady':False,'servicesChanged':False,'databaseWrites':0}
os.write(_COMBINED_OUTPUT_FD,(json.dumps(value)+'\\n').encode())
'''
        value = self.report(execute(M.memory_wrapper(raw)), 0)
        self.assertEqual(value['sha256'], hashlib.sha256(raw).hexdigest())

    def test_output_limit_is_one_small_safe_json(self):
        value = self.report(execute(M.memory_wrapper(M.combined_source(image_source(oversized=True), lifecycle_source()))), 1)
        self.assertEqual(value['code'], 'COMBINED_OUTPUT_LIMIT')
        self.assertEqual(value['phase'], 'output')


if __name__ == '__main__':
    unittest.main()
