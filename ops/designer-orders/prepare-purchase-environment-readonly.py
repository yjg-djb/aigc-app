"""Create a terminal-pasteable, read-only command locally. Does not connect anywhere."""

import hashlib
from pathlib import Path
import sys


def command(folder):
    source = (folder / "purchase-environment-readonly.py").read_text(encoding="utf-8")
    sql = (folder / "purchase-environment-samples.sql").read_text(encoding="utf-8")
    marker = 'SAMPLE_SQL = "__SAMPLE_SQL__"'
    if source.count(marker) != 1 or "IDO_PURCHASE_INVENTORY" in source or "IDO_PURCHASE_INVENTORY" in sql:
        raise ValueError("SOURCE_MARKER_INVALID")
    source = source.replace(marker, "SAMPLE_SQL = " + repr(sql))
    compile(source, "<purchase-environment-readonly>", "exec")
    return "sudo -n python3 -I -B - <<'IDO_PURCHASE_INVENTORY'\n" + source + "IDO_PURCHASE_INVENTORY\n"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python prepare-purchase-environment-readonly.py <new-output-file>")
    data = command(Path(__file__).resolve().parent).encode("utf-8")
    with Path(sys.argv[1]).open("xb") as stream:
        stream.write(data)
    print("Prepared read-only command; bytes=" + str(len(data)) + "; sha256=" + hashlib.sha256(data).hexdigest())
