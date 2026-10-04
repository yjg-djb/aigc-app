import pathlib
import shutil

stage = pathlib.Path(__file__).parent
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
for name in ['content-community-postgres', 'management-app-joint-postgres', 'platform-supervision-postgres']:
    relative = 'tests/integration/' + name + '.test.ts'
    path = stage / relative
    text = path.read_text(encoding='utf-8')
    added = 'import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";\n'
    pragma = '// @vitest-environment node\n'
    if text.startswith(added + pragma):
        text = pragma + added + text[len(added + pragma):]
    if name == 'management-app-joint-postgres':
        before = "  'postgres://postgres:management-local-test@127.0.0.1:25437/postgres'].includes(connection)"
        after = "  'postgres://postgres:management-local-test@127.0.0.1:25437/postgres',\n  'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app'].includes(connection)"
        assert text.count(before) == 1
        text = text.replace(before, after)
    path.write_text(text, encoding='utf-8')
    shutil.copyfile(path, actual / relative)
print('Three PG fixture headers retained; one exact synthetic loopback connection allowed.')
