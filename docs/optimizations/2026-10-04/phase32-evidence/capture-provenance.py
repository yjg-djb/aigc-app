import hashlib
import json
import pathlib
import subprocess
root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
paths = ['server/context/content-community.ts', 'server/orchestration/content-community-service.ts', 'server/storage/postgres/content-community-repository.ts', 'server/storage/postgres/schema-migrations.ts']
record = {'baselineCommit': head, 'kind': 'pre-implementation reproduction only', 'passed': 1, 'failed': 3, 'rawLog': 'publication-receipt-baseline.log', 'interpretation': 'Real isolated PostgreSQL: draft replay after publication, publish replay after withdrawal, and withdrawal replay after republish return the later current row instead of original receipt. Conflicting original-key request stays rejected. No proposed migration or source fix was installed.', 'source': [], 'scope': 'Staged outside actual repository. No actual source/config changes, no live calls. Unique phase32 database removed; original PostgreSQL container restored exited. Standalone strict typing/lint not yet run; these are behavioral reproduction only.'}
for path in paths:
    assert subprocess.check_output(['git', 'diff', '--', path], cwd=root) == b''
    record['source'].append({'path': path, 'sha256': hashlib.sha256((root / path).read_bytes()).hexdigest(), 'gitBlob': subprocess.check_output(['git', 'rev-parse', f'{head}:{path}'], cwd=root, text=True).strip()})
(stage / 'baseline-provenance.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'baseline': head, 'red': 3, 'greenControl': 1, 'sourceFiles': len(paths)}))
