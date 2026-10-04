import pathlib
import shutil
stage = pathlib.Path(__file__).parent
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
name = 'tests/unit/content-community-routes.test.ts'
path = stage / name
text = path.read_text(encoding='utf-8')
before = '{expected_version:0,content_kind:"product",title:"真实作品",body:"真实作品说明"},key);'
after = '{fields:{expected_version:0,content_kind:"product",title:"真实作品",body:"真实作品说明"}},key);'
assert text.count(before) == 1
path.write_text(text.replace(before, after), encoding='utf-8')
shutil.copyfile(path, actual / name)
