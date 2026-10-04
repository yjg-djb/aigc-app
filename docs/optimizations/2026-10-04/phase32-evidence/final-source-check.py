import hashlib
import json
import pathlib
import subprocess
import sys
import time
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
stage = pathlib.Path(__file__).parent
root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
paths = ['server/context/content-community.ts', 'server/orchestration/content-community-service.ts',
  'server/storage/postgres/content-community-repository.ts', 'server/storage/postgres/content-mutation-receipt-schema.ts',
  'tests/fixtures/content-mutation-schema-catalog.ts', 'tests/integration/content-mutation-receipt-postgres.test.ts',
  'tests/integration/content-community-postgres.test.ts', 'tests/integration/management-app-joint-postgres.test.ts',
  'tests/integration/platform-supervision-postgres.test.ts', 'tests/unit/content-publication-request.test.ts',
  'tests/unit/mobile-current-api-payloads.test.ts', 'tests/unit/content-community-routes.test.ts',
  'tests/unit/ai-private-publication.test.ts']
command = ['node', 'node_modules/eslint/bin/eslint.js', *paths, '--format', 'json']
label = sys.argv[1] if len(sys.argv) > 1 else 'source-lint-final'
raw = stage / (label + '.txt')
assert not raw.exists()
started = time.monotonic()
result = subprocess.run(command, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
raw.write_bytes(result.stdout)
data = json.loads(result.stdout.decode('utf-8-sig'))
record = {'command': command, 'cwd': str(root), 'exitCode': result.returncode,
  'elapsedSeconds': round(time.monotonic()-started,2), 'rawLog': raw.name,
  'sha256': hashlib.sha256(raw.read_bytes()).hexdigest(), 'files':len(data),
  'errors': sum(row['errorCount'] for row in data), 'warnings':sum(row['warningCount'] for row in data)}
(stage/(label + '.json')).write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')
manifest = {name: hashlib.sha256((root/name).read_bytes()).hexdigest() for name in paths}
(stage/'final-source-hashes.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
print(json.dumps(record))
sys.exit(result.returncode)
