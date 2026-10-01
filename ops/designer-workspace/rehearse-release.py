"""Run only inside a disposable Linux container, with /srv mounted as tmpfs."""
import importlib.util
import json
import os
import subprocess
from pathlib import Path


def main():
    mounts = Path('/proc/mounts').read_text().splitlines()
    if not any(line.split()[1:3] == ['/srv', 'tmpfs'] for line in mounts):
        raise RuntimeError('ISOLATED_TMPFS_REQUIRED')
    here = Path(__file__).resolve().parent
    spec = importlib.util.spec_from_file_location('repair_derive', here / 'derive-runtime.py')
    derive = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(derive)
    parent = here.parents[1] / '.tmp/native-admission-rollout-83e1f877adaf/host-runtime'
    expected = derive.derive(lambda name: (parent / name).read_bytes())
    root = Path(derive.AFTER)
    if root.exists():
        raise RuntimeError('FRESH_REHEARSAL_REQUIRED')
    for name, raw in expected.items():
        target = root / name
        target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        target.write_bytes(raw)
        target.chmod(0o444)
    program = (
        'import importlib.util,json;from pathlib import Path;'
        'p=Path(' + repr(derive.AFTER) + ')/"runtime/linux-release.py";'
        's=importlib.util.spec_from_file_location("release",p);'
        'm=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
        'r=m.verify_release_inputs(' + repr(derive.ID) + ','
        + repr('9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6')
        + ');print(json.dumps(r.recheck()));r.close()'
    )
    def drop_identity():
        os.setgid(1000)
        os.setuid(1000)
    result = subprocess.run(['/usr/local/bin/python', '-I', '-B', '-c', program],
        capture_output=True, text=True, timeout=20, preexec_fn=drop_identity, check=True)
    proof = json.loads(result.stdout)
    assert proof['status'] == 'public-release-inputs-verified'
    assert proof['credentialsRead'] is False and proof['dockerActionsExecuted'] is False
    print(json.dumps({'status': 'isolated-linux-release-verified', 'serviceUid': 1000,
        'files': len(expected), 'proof': proof, 'network': False, 'hostDockerSocket': False}))


if __name__ == '__main__':
    main()
