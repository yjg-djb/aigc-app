"""Read-only public runtime and effective systemd binding checks. No CLI.
Verified common, derivation and unit modules are supplied by the host loader.
"""
import hashlib
from pathlib import Path
import re

BEFORE = Path('/srv/ido-mobile-candidate-v1/management-20260913-v2')
AFTER = Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1')
ROOT = Path('/etc/systemd/system')
BASELINE = {
    'ido-mobile-candidate-v1.service': {
        'unit': 'bcb2c63d586c73c3ad406055e1debcdff1fa545503971be434aefdb5612ef109',
        'theme': '72e3b2b97a05d3d2ed95f747ca47c84f2d3c550e2335dc456dfaa1983f28a8ec'},
    'ido-mobile-candidate-v1-recovery.service': {
        'unit': '6b2a959d512faafd935cf3cd5bb590d07473d92b5b531d0149548acc18229438',
        'theme': 'a99858e7ef5a2f1e57ec151d62f906a4b9a6c528b651112d39d600810b835914'},
}
AFTER_MANIFEST = '8913f216239d98a23c3c7c8db24c7b7be0e9941f8956311b2ae9cfbf6a857378'


def require(value):
    if value is not True:
        raise ValueError('SESSION_RUNTIME_BINDING_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def verify_command(value, expected):
    if expected is None:
        require(value == '')
        return
    require(value.count('{') == value.count('}') == 1)
    require([s.strip() for s in re.findall(r'(?:^|[\s{])path=([^;]+);', value)] == ['/usr/bin/python3'])
    require([s.strip() for s in re.findall(r'argv\[\]=([^;]+);', value)] == [expected])
    require(re.findall(r'ignore_errors=([^;\s]+)', value) == ['no'])


class RuntimeBinding:
    def __init__(self, common, derivation, units):
        self.C, self.derive, self.U = common, derivation, units

    def verify_public_files(self, plan):
        require(plan['beforeManifest'] == self.derive.PARENT_PIN and plan['afterManifest'] == AFTER_MANIFEST
                and plan['schema'] == self.derive.SCHEMA)
        # The derivation verifies all 82 old files, including deploy/manifest.
        expected = self.derive.derive(lambda name: self.C.read(BEFORE / name))
        require(sha(expected[self.derive.MANIFEST]) == AFTER_MANIFEST
                and sha(expected[self.derive.TEMPLATE]) == plan['afterTemplate'])
        for name, raw in expected.items():
            require(self.C.read(AFTER / name) == raw)
        return True

    def baseline_units(self):
        result = {}
        for unit, pins in BASELINE.items():
            folder = ROOT / (unit + '.d')
            raw = {'unit': self.C.read(ROOT / unit), 'theme': self.C.read(folder / self.U.THEME)}
            require(all(sha(raw[key]) == pin for key, pin in pins.items()))
            result[unit] = raw
        return result

    def verify_effective_units(self, which):
        require(which in ('before', 'after'))
        self.baseline_units()
        folder_name = self.U.BEFORE if which == 'before' else self.U.AFTER
        dropins = self.U.dropins(folder_name)
        runner = '/usr/bin/python3 -I -B ' + folder_name + '/runtime/linux-runner.py'
        for unit in self.U.UNITS:
            folder = ROOT / (unit + '.d')
            self.C.directory(folder)
            require({p.name for p in folder.iterdir()} == {self.U.THEME, self.U.DROPIN})
            require(self.C.read(folder / self.U.DROPIN) == dropins[unit])
            raw = self.C.command(['/usr/bin/systemctl', 'show', unit,
                                  '--property=FragmentPath,DropInPaths,NeedDaemonReload,ExecStart,ExecStopPost', '--all'],
                                 timeout=15, limit=32768)
            rows = raw.decode('ascii').splitlines()
            fields = dict(row.split('=', 1) for row in rows)
            require(len(fields) == len(rows) and set(fields) in (
                {'FragmentPath', 'DropInPaths', 'NeedDaemonReload', 'ExecStart', 'ExecStopPost'},
                {'FragmentPath', 'DropInPaths', 'NeedDaemonReload', 'ExecStart'}))
            require(fields['FragmentPath'] == str(ROOT / unit)
                    and fields['DropInPaths'].split() == [str(folder / self.U.THEME), str(folder / self.U.DROPIN)]
                    and fields['NeedDaemonReload'] == 'no')
            suffix = ' ' + self.U.ID + ' ' + self.U.AUTHORITY
            verify_command(fields['ExecStart'], runner + (' --run' if unit == self.U.MAIN else ' --recover') + suffix)
            verify_command(fields.get('ExecStopPost', ''), runner + ' --recover' + suffix if unit == self.U.MAIN else None)
        return True
