"""Read only the owned, synthetic integration database at an exported snapshot."""
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys

sys.dont_write_bytecode=True

database, snapshot_id = sys.argv[1:]
if not re.fullmatch('ai_ops_install_[a-f0-9]{32}(?:_restored)?',database) or not re.fullmatch('[A-Fa-f0-9]{8}-[A-Fa-f0-9]{8}-[0-9]+',snapshot_id):
    raise ValueError('SYNTHETIC_SNAPSHOT_REQUIRED')
container='ido-ai-operations-test-20260922'
label=subprocess.run(['docker','inspect',container,'--format','{{index .Config.Labels "ido.task"}}'],check=True,capture_output=True,text=True).stdout.strip()
if label!='ai-operations-20260922':raise ValueError('TEST_CONTAINER_OWNERSHIP_REQUIRED')
spec=importlib.util.spec_from_file_location('ops_snapshot',Path(__file__).resolve().parents[2]/'ops/management/ai-operations-snapshot.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class Snapshot:
    def query(self,sql):
        statement="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;SET TRANSACTION SNAPSHOT '"+snapshot_id+"';SET LOCAL statement_timeout='5s';"+sql+'ROLLBACK;'
        return subprocess.run(['docker','exec','-i',container,'psql','-X','-qAt','--no-password','-U','agent_app_test','-d',database,'-v','ON_ERROR_STOP=1'],input=statement,text=True,capture_output=True,check=True,timeout=15).stdout.strip()

print(json.dumps(module.fingerprint(Snapshot())))
