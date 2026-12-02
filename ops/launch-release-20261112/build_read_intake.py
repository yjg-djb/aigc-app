"""Package only the publisher's restored-job intake for the staging operator."""
import argparse
from hashlib import sha256
import io
from pathlib import Path
import zipfile


ENTRY = b'''import json
import os
import sys
if not sys.flags.isolated or sys.argv[1:] not in (["register-isolated-read"], ["resume-isolated-read"], ["review-isolated-r3-attachment"], ["submit-isolated-r3-attachment"]):
    raise SystemExit("Use isolated Python and register-isolated-read or resume-isolated-read")
os.umask(0o077)
sys.path.insert(0, sys.argv[0])
from isolated_read_intake import controller_attachment, register, resume
if sys.argv[1].endswith("-r3-attachment"):
    result = controller_attachment(submit=sys.argv[1] == "submit-isolated-r3-attachment")
else:
    result = (register if sys.argv[1] == "register-isolated-read" else resume)()
print(json.dumps(result, sort_keys=True))
'''


def build(directory):
    source = Path(__file__).resolve().parent
    files = {name: (source / name).read_bytes() for name in ("execution_bundle.py", "isolated_read_intake.py")}
    files["__main__.py"] = ENTRY
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, data in sorted(files.items()):
            compile(data, name, "exec")
            archive.writestr(zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED)
    raw = buffer.getvalue()
    digest = sha256(raw).hexdigest()
    output = directory / ("ido-6296-read-intake-" + digest[:12] + ".pyz")
    if output.exists():
        if output.read_bytes() != raw:
            raise ValueError("OUTPUT_CONFLICT")
    else:
        with output.open("xb") as stream:
            stream.write(raw)
    return output, digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_directory", type=Path)
    args = parser.parse_args()
    path, digest = build(args.output_directory)
    print(f"{digest}  {path.name}")
