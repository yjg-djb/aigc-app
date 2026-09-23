"""Produce a single pinned controller for the exact successful staging receipt."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import zlib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def main():
    sources = {}
    for name in ('switch.py', 'catalog.py'):
        raw = (HERE / name).read_bytes().replace(b'\r\n', b'\n')
        compile(raw, name, 'exec')
        sources[name] = dict(sha256=hashlib.sha256(raw).hexdigest(),
                            data=base64.b64encode(zlib.compress(raw, 9)).decode())
    template = (HERE / 'control-template.py').read_text(encoding='utf-8')
    assert template.count('SOURCES = None') == 1
    output = template.replace('SOURCES = None', 'SOURCES = ' + repr(sources)).encode()
    compile(output, 'display-repair-control.py', 'exec')
    spec = importlib.util.spec_from_file_location('display_switch_seal', HERE / 'switch.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    scope = hashlib.sha256(json.dumps(module.SCOPE, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    path = ROOT / '.tmp/display-repair-20260923-v1/display-repair-control-v2.py'
    path.write_bytes(output)
    print(json.dumps(dict(path=str(path), bytes=len(output), sha256=hashlib.sha256(output).hexdigest(), scopeSha256=scope)))


if __name__ == '__main__':
    main()
