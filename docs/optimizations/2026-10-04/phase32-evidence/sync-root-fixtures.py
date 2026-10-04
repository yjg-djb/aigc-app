import hashlib
import json
import pathlib
import shutil

stage = pathlib.Path(__file__).resolve().parent
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
catalog = json.loads((stage / 'schema-catalog-fixture.json').read_text(encoding='utf-8'))
entries = [{'statement': item['statement'], 'rows': item['rows']} for item in catalog['statements']]
fixture = stage / 'tests/fixtures/content-mutation-schema-catalog.ts'
fixture.parent.mkdir(parents=True, exist_ok=True)
fixture.write_text('// Real isolated PostgreSQL catalog capture for the storage-only payload fixture.\n'
    '// This fixture does not certify SQL behavior; real PostgreSQL integration tests do.\n'
    'export const contentMutationSchemaCatalog: readonly {\n'
    '  readonly statement: string; readonly rows: readonly Readonly<Record<string, unknown>>[];\n'
    '}[] = ' + json.dumps(entries, ensure_ascii=False, indent=2) + ';\n', encoding='utf-8')
paths = ['tests/integration/content-community-postgres.test.ts',
    'tests/integration/management-app-joint-postgres.test.ts',
    'tests/integration/platform-supervision-postgres.test.ts',
    'tests/unit/mobile-current-api-payloads.test.ts',
    'tests/fixtures/content-mutation-schema-catalog.ts']
hashes = {}
for name in paths:
    source, target = stage / name, actual / name
    assert source.is_file(), name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    expected = hashlib.sha256(source.read_bytes()).hexdigest()
    assert hashlib.sha256(target.read_bytes()).hexdigest() == expected
    hashes[name] = expected
(stage / 'root-fixture-sync.json').write_text(json.dumps(hashes, indent=2) + '\n', encoding='utf-8')
print(json.dumps(hashes))
