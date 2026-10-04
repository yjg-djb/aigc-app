import pathlib

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
targets = {
    'tests/integration/content-community-postgres.test.ts': 'await applyPostgresMigrations(database,postgresSchemaMigrations);',
    'tests/integration/management-app-joint-postgres.test.ts': 'await applyPostgresMigrations(db,managementAppRuntimeMigrations);',
    'tests/integration/platform-supervision-postgres.test.ts': 'await applyPostgresMigrations(db, [...postgresSchemaMigrations, platformSupervisionMigration]);',
}
for relative, anchor in targets.items():
    original = (root / relative).read_text(encoding='utf-8')
    assert original.count(anchor) == 1 and 'installContentMutationReceiptSchema' not in original
    database = 'database' if relative.endswith('content-community-postgres.test.ts') else 'db'
    addition = 'import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";\n'
    updated = addition + original.replace(anchor, anchor + f'await installContentMutationReceiptSchema({database});')
    target = stage / relative
    assert not target.exists()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(updated, encoding='utf-8')
    print(relative)
