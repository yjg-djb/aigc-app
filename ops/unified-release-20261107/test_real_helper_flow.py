"""Run production schema.install itself against an isolated local Docker volume.
All resource overrides are confined to this test and are never deployment evidence.
"""
import copy,hashlib,importlib.util,json,subprocess,time,types
from pathlib import Path
spec=importlib.util.spec_from_file_location('actual_schema','/source/schema.py');S=importlib.util.module_from_spec(spec);spec.loader.exec_module(S)
class DeployError(Exception):pass
def docker(args,raw=None,timeout=60,limit=65536):
    assert all('34bcd68236c945dcaa6c181b1d505867' not in a for a in args)
    p=subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*args],input=raw,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    if p.returncode:raise DeployError('LOCAL_DOCKER_COMMAND_FAILED')
    assert len(p.stdout)<=limit;return p.stdout
def inspect(kind,name):
    result=json.loads(docker([kind,'inspect',name],limit=2*1024*1024));assert len(result)==1;return result[0]
S.ID='synthetic-helper-flow';S.DATABASE='helper_schema';S.VOLUME='codex-unified-helper-flow-20261107';S.NAME='codex-unified-helper-flow-runner-20261107'
S.DB_IMAGE=inspect('image','pgvector/pgvector:pg16')['Id'];S.IDENTITY=json.loads(Path('/evidence/helper-flow-identity.json').read_bytes())
assert S.IDENTITY['database']=='helper_schema'
S.INSTALL=Path('/evidence/migration/install.sql').read_bytes();S.VERIFY=Path('/evidence/migration/verify.sql').read_bytes();S.INPUTS=json.loads(Path('/evidence/migration/migration-inputs.json').read_bytes())
original_sql=S.INSTALL;original_inputs=copy.deepcopy(S.INPUTS)
C=types.SimpleNamespace(docker=docker,inspect=inspect,DeployError=DeployError)
class Host:
    def __init__(self):
        self.C=C;self.schema_committed=False;self.records={};self.started=time.monotonic()
        self.reader=types.SimpleNamespace(read=lambda:{'resources':{'volume':{'app-db':S.VOLUME}}})
    def guard(self,*a):assert time.monotonic()-self.started<180
    def stopped(self):
        self.guard();assert not docker(['container','ls','-aq','--filter','volume='+S.VOLUME]).strip()
    def record(self,name,value):
        self.guard();assert name not in self.records;self.records[name]=value

S.INSTALL=original_sql.replace(b'COMMIT;\n',b'SELECT 1/0;\nCOMMIT;\n')
assert S.INSTALL!=original_sql;S.INPUTS['files']['install.sql']['sha256']=hashlib.sha256(S.INSTALL).hexdigest()
rollback=Host()
try:S.install(rollback);raise AssertionError('Injected late failure did not fail')
except DeployError:pass
assert rollback.schema_committed is False and rollback.records['schema-transaction-rolled-back']['legacyLedgerVerified'] is True
rollback.stopped();print(json.dumps(dict(phase='real-helper-rollback-and-cleanup-passed',syntheticDatabase=True)),flush=True)
S.INSTALL=original_sql;S.INPUTS=original_inputs
success=Host();assert S.install(success) is True
assert success.schema_committed is True and success.records['schema-installed']['verified'] is True
success.stopped()
print(json.dumps(dict(status='real-helper-migration-flow-passed',schema='0148_display_payload_erasure_candidate',lateFailureRollback=True,
    helperCleanup=True,tests=2,syntheticDatabase=True,serverAccess=False,mobileBuilds=0)),flush=True)
