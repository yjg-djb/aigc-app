import pathlib
import shutil

actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
relative = 'tests/unit/content-community-routes.test.ts'
text = (actual / relative).read_text(encoding='utf-8')
before = '''    const publish=vi.fn().mockResolvedValue({status:201,item:{id:"90000000-0000-4000-8000-000000000010"},replayed:false});
    const service=createContentCommunityService({ensurePrincipal:vi.fn(),getOwnedCreation:vi.fn().mockResolvedValue({}),publish} as never);'''
after = '''    const publishRequest=vi.fn().mockResolvedValue({status:200,item:{id:"90000000-0000-4000-8000-000000000010"},replayed:false});
    const service=createContentCommunityService({ensurePrincipal:vi.fn(),publishRequest} as never);'''
assert text.count(before) == 1
text = text.replace(before, after)
before = '    expect(publish).toHaveBeenCalledOnce();'
after = '''    expect(publishRequest).toHaveBeenCalledExactlyOnceWith(principal.accountId,
      "90000000-0000-4000-8000-000000000010",
      {expected_version:0,content_kind:"product",title:"真实作品",body:"真实作品说明"},key);'''
assert text.count(before) == 1
text = text.replace(before, after)
target = stage / relative
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(text, encoding='utf-8')
shutil.copyfile(target, actual / relative)
print(relative)
