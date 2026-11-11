"""Run the sealed historical U.prepare unchanged on an isolated real Linux filesystem.

The 3,075-byte historical receipt is reproduced from already committed original
bindings plus the sealed publisher's expected fields. Its bytes MUST match the
publisher's original SHA exactly. This is historical verification, not a new host
receipt. The test never calls a deployment main or a service operation.
"""
import base64, gzip, hashlib, importlib.util, json, subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.tmp/creation-display-release-20261111-v1'
ORIGINAL_RECEIPT_SHA = '0e789e656d863b67a31e69f05d42479f31638504fe96ccf16615f9a4abc8282f'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


D = load('historical_derive_for_default_prepare', ROOT / 'ops/crowdfunding-cover-20261110/derive-switch.py')
plan_raw = gzip.decompress(D.PLAN_ARCHIVE.read_bytes())
assert D.sha(plan_raw) == D.PLAN_SHA
X = D.module('sealed_plan', plan_raw)
recovery_raw = gzip.decompress(base64.b85decode(X.RECOVERY_ENTRY))
assert D.sha(recovery_raw) == X.RECOVERY_SCRIPT_SHA
R = D.module('sealed_recovery', recovery_raw)
code = gzip.decompress(base64.b85decode(R.CODEX_ENTRY))
assert D.sha(code) == R.CODEX_ENTRY_SHA
U = R.sealed_codex(Path('/sealed-local/review.py'))
value, files = U.payload()
P = load('historical_original_bindings', ROOT / 'ops/hotfix-0148-20261107/prepare-recovery.py')
inputs, original = value['imageInputs'], P.ORIGINAL
receipt = dict(apiImage=original['apiImage'], agentImage=original['agentImage'],
               apiParentImage=inputs['api']['parentImage'], agentParentImage=inputs['agent']['parentImage'],
               apiProof=inputs['api']['expectedProof'], agentProof=inputs['agent']['expectedProof'], sourceCommit=inputs['sourceCommit'],
               status='unified-images-built-not-deployed', imagesBuilt=2, mobileBuilds=0, databaseWrites=0, paidCalls=0, servicesChanged=False,
               runtime=dict(directory='/srv/ido-mobile-candidate-v1/creation-review32-20261106-v1',
                            manifestSha256='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501',
                            templateSha256='21024cc9e49d519e8a63724464c5e6138424eb224a0eb7b49b84308b885ddc66', verifiedFiles=107))
raw = (json.dumps(receipt, sort_keys=True) + '\n').encode()
assert D.sha(raw) == ORIGINAL_RECEIPT_SHA
program = 'CODE=' + repr(base64.b64encode(code).decode()) + '\nRECEIPT=' + repr(base64.b64encode(raw).decode()) + '\n' + r'''
import base64,hashlib,json,os,sys,types
from pathlib import Path
home=Path('/var/tmp/ido-unified-images-e6a90734c394-r2');home.mkdir(mode=0o700)
raw=base64.b64decode(RECEIPT);f=home/'receipt.json';f.write_bytes(raw);f.chmod(0o600)
existing=Path('/srv/ido-mobile-candidate-v1/ai-quota-accounts-20261110-v1');existing.mkdir(parents=True);(existing/'marker').write_bytes(b'unchanged')
code=base64.b64decode(CODE);U=types.ModuleType('sealed_unified');U.__file__='/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/ido-creation-display-release-20261111-v1/run.py'
exec(compile(code,U.__file__,'exec'),U.__dict__)
value,files=U.payload();reads=[]
def audit(event,args):
 if event in ('subprocess.Popen','os.system','os.mkdir','os.remove','os.rmdir','os.rename','os.chmod','os.chown','os.symlink','os.link','os.truncate'):
  raise AssertionError('unexpected mutation '+event)
 if event=='open':
  path,mode,flags=args
  assert not (flags & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC|os.O_APPEND)), ('unexpected write',path)
  reads.append(str(path))
sys.addaudithook(audit)
for index in range(2):
 derived,helpers,bound=U.prepare(value,files)
 assert derived.IMAGE==bound['imageReceipt']['apiImage']
 assert derived.AGENT_IMAGE==bound['imageReceipt']['agentImage']
assert (existing/'marker').read_bytes()==b'unchanged'
assert f.read_bytes()==raw
print(json.dumps(dict(status='default-sealed-prepare-readonly-passed',realLinux=True,defaultPrepare=True,invocations=2,
 historicalReceiptSha256=hashlib.sha256(raw).hexdigest(),originalReceiptPinMatched=True,receiptBytes=len(raw),
 historicalReceiptMode=oct(f.stat().st_mode&0o777),mutatingAuditEvents=0,servicesInvoked=0,existingRuntimeUntouched=True,serverChanged=False)))
'''
image = subprocess.check_output(['docker', 'image', 'inspect', 'ido-quota-fullstart-20261110-agent:local', '--format', '{{.Id}}'], text=True).strip()
result = subprocess.run(['docker', 'run', '--rm', '-i', '--pull=never', '--network=none', '--read-only', '--user=0:0', '--cap-drop=ALL',
                         '--security-opt=no-new-privileges', '--tmpfs', '/var/tmp:rw,mode=1777', '--tmpfs', '/srv:rw,mode=755',
                         '--entrypoint=python', image, '-I', '-B', '-'], input=program.encode(), capture_output=True, timeout=90)
assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')[-2000:]
proof = json.loads(result.stdout)
proof.update(historicalControllerSha256=R.CODEX_ENTRY_SHA, localLinuxImage=image,
             evidence='Unchanged sealed U.prepare; historical receipt bytes reconstructed from sealed expectations and original committed bindings, matching the original fixed SHA exactly.',
             currentHostReceiptCaptured=False, releaseEntryChanged=False, mobileBuilds=0, paidCalls=0)
(WORK / 'default-prepare-proof.json').write_bytes(json.dumps(proof, indent=2).encode() + b'\n')
print(json.dumps(proof))
