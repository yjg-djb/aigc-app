"""Render the reviewed Python + SQL as a directly pasteable shell command."""
import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
source = (ROOT / "ops/designer-workspace/flow-records-readonly.py").read_text(encoding="utf-8")
sql = (ROOT / "ops/designer-workspace/flow-records.sql").read_text(encoding="utf-8")
if source.count('SQL = "__FLOW_SQL__"') != 1 or '"""' in sql:
    raise ValueError("UNEXPECTED_SOURCE")
source = source.replace('SQL = "__FLOW_SQL__"', 'SQL = r"""' + sql + '"""')
ast.parse(source)
command = "sudo -n python3 -I -B - <<'IDO_FLOW_READONLY'\n" + source + "IDO_FLOW_READONLY\n"
path = ROOT / "docs/optimizations/2026-10-02/creation-display-flow-readonly-command.txt"
path.write_text(command, encoding="utf-8", newline="\n")
print(path)
