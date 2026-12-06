"""Isolated-mode entry. The installed directory and all modules must be root-owned and unwritable by other users."""
import os
from pathlib import Path
import stat
import sys

root=Path("/usr/local/lib/ido-0149-scope-inputs")
if Path(__file__).absolute()!=root/"entry.py" or os.getuid()!=0:raise SystemExit(1)
for path in (root,*root.parents,*(root/name for name in ("entry.py","materialize_scope.py","successor_contract.py","verify_scope_layout.py"))):
    info=path.lstat()
    if info.st_uid!=0 or info.st_gid!=0 or stat.S_ISLNK(info.st_mode) or info.st_mode&0o022:raise SystemExit(1)
sys.path.insert(0,str(root))
from materialize_scope import materialize
try:
    result=materialize()
    print("SUCCESSOR_INPUTS_"+result["status"].replace("-","_").upper())
except Exception:
    raise SystemExit("SUCCESSOR_CREDENTIAL_PREPARATION_FAILED")

