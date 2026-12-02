"""Build the original publisher's installation-only entry independently of the business rollout."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ENTRY = b'''import json,os,sys
from pathlib import Path
if not sys.flags.isolated or sys.flags.optimize or os.geteuid()!=0:
    raise SystemExit("ORIGINAL_INSTALLER_REQUIRED")
sys.path.insert(0,sys.argv[0])
import execution_bundle as E
import isolated_cloud_install as install
try:
    path=Path(sys.argv[0])
    digest=E.sha(E.read(path,131072,owner=0,mode=0o444))
    if path!=Path("/srv/ido-6296-r3-install")/(digest+".pyz"):
        raise ValueError("OTHER_INSTALL_RELEASE")
    print(json.dumps(install.dispatch(sys.argv[1:],digest),sort_keys=True),flush=True)
except Exception as error:
    code=str(error) if isinstance(error,ValueError) else ""
    code=code if code and code.isascii() and code.replace("_","").isalnum() and len(code)<=120 else type(error).__name__
    print(json.dumps(dict(status="installation-refused",code=code)),flush=True)
    raise SystemExit(1)
'''


def build(directory):
    source = Path(__file__).resolve().parent
    files = {n:(source/n).read_bytes().replace(b"\r\n",b"\n") for n in
             ("execution_bundle.py","isolated_read_intake.py","isolated_existing_install.py","isolated_cloud_install.py")}
    files["__main__.py"] = ENTRY
    out=BytesIO()
    with ZipFile(out,"w") as archive:
        for name,raw in sorted(files.items()):
            compile(raw,name,"exec")
            member=ZipInfo(name,(2026,12,3,0,0,0))
            member.create_system=3
            member.external_attr=0o100444 << 16
            archive.writestr(member,raw,compress_type=ZIP_DEFLATED)
    raw=out.getvalue()
    digest=sha256(raw).hexdigest()
    path=directory/("ido-6296-existing-install-"+digest[:12]+".pyz")
    if path.exists():
        if path.read_bytes()!=raw:
            raise ValueError("INSTALL_ARTIFACT_CONFLICT")
    else:
        with path.open("xb") as output:
            output.write(raw)
    return path,digest,len(raw)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory",type=Path)
    print(*build(parser.parse_args().directory))
