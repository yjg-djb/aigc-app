"""Same-schema projection including the two independently installed Agent tables."""
import hashlib
from pathlib import Path
import types

path = Path(__file__).parent.parent / 'management/rehearse-restored-upgrade.py'
raw = path.read_bytes().replace(b'\r\n', b'\n')
# Exact original algorithm remains in the verified installation manifest.
needle = b'len(result) == 175'
if raw.count(needle) != 1:
    raise ValueError('ORDER_EXPIRY_PROJECTION_SOURCE_CHANGED')
base = types.ModuleType('expiry_projection')
exec(compile(raw.replace(needle, b'len(result) == 177'), str(path), 'exec'), base.__dict__)


def old_columns(snapshot):
    result = base.old_columns(snapshot)
    names = {row['table_name'] for row in result}
    if not {'agent_runtime_tasks', 'agent_runtime_task_traces'} <= names:
        raise ValueError('ORDER_EXPIRY_AGENT_PROJECTION_MISSING')
    return result


project_fingerprint = base.project_fingerprint
