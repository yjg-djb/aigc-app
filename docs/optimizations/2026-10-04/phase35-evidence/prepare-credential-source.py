import pathlib
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
name='apps/mobile/src/shared/commerce/commerceSessionRepository.ts'
text=(root/name).read_text(encoding='utf-8')
before='return { ...value, auth: "required", assertSessionBinding: () => { assertSession(); value?.assertSessionBinding?.(); } };'
after='return { ...value, auth: "required", expectedSessionBinding: binding, assertSessionBinding: () => { assertSession(); value?.assertSessionBinding?.(); } };'
assert text.count(before)==1
target=stage/name
target.parent.mkdir(parents=True,exist_ok=True)
target.write_text(text.replace(before,after),encoding='utf-8')
print('Staged one credential-binding production change; actual source unchanged.')
