import hashlib
import json
import pathlib
import subprocess

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
def read(name): return json.loads((stage / name).read_text(encoding='utf-8-sig'))
assert subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip() == '81053606fdd6afa235b39059cf93d0fec34c7bfc'
node = read('node-image-validation-verification.json')['sources']
python = read('python-actual-verification.json')['sourceFiles']
files = [item['path'] for item in node + python]
assert len(files) == len(set(files)) == 18
for item in node + python:
    expected = item.get('actualSha256', item.get('sha256'))
    assert hashlib.sha256((root / item['path']).read_bytes()).hexdigest() == expected.lower(), item['path']
assert not subprocess.check_output(['git', 'diff', '--cached', '--name-only'], cwd=root, text=True).strip()
subprocess.run(['git', 'add', '--', *files], cwd=root, check=True)
assert set(subprocess.check_output(['git', 'diff', '--cached', '--name-only'], cwd=root, text=True).splitlines()) == set(files)
subprocess.run(['git', 'diff', '--cached', '--check'], cwd=root, check=True)
subprocess.run(['git', 'commit', '-m', 'fix(media): require authenticated full image decoding before photo admission'], cwd=root, check=True)
print(subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip())
