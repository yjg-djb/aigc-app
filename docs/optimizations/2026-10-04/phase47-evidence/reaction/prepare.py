import pathlib, shutil
actual=pathlib.Path(r"C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
stage=pathlib.Path(__file__).parent
relative=pathlib.Path("apps/mobile/tests/home-reaction-recovery.test.tsx")
for base in [stage,stage/"baseline"]:
    target=base/relative
    target.parent.mkdir(parents=True,exist_ok=True)
    assert not target.exists()
    shutil.copyfile(actual/relative,target)
