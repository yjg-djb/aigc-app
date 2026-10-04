from pathlib import Path
import hashlib,json
stage=Path(__file__).parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
prior=stage.parent/'uiux42-phase42'
files=['apps/mobile/src/features/commerce/DesignerCartPanel.tsx','apps/mobile/src/shared/commerce/designerCartClient.ts']
records=[]
for relative in files:
    source=(prior/relative) if relative.endswith('designerCartClient.ts') else actual/relative
    data=source.read_bytes()
    if relative.endswith('designerCartClient.ts'):
        assert hashlib.sha256(data).hexdigest()=='74633854c31191483831da7bff8275d95ff44d8653516d9fdc2aac9d33a9d63c'
    for prefix in ['original','']:
        dest=stage/prefix/relative; dest.parent.mkdir(parents=True,exist_ok=True)
        assert not dest.exists(); dest.write_bytes(data)
    records.append({'path':relative,'copiedFrom':str(source),'sha256':hashlib.sha256(data).hexdigest()})
(stage/'source-provenance.json').write_text(json.dumps({'kind':'staged_baseline_capture','phase42OverlayRequired':True,'files':records},indent=2)+'\n',encoding='utf-8')
base=(prior/'baseline.config.mts').read_text(encoding='utf-8').replace('uiux42-phase42','uiux42-phase43').replace('designer-cart-recovery.test.tsx','designer-cart-removal-recovery.test.tsx')
base=base.replace('import { defineConfig }','import { readFileSync } from "node:fs";\nimport { defineConfig }')
base=base.replace('root: actual, resolve:', '''root: actual, plugins: [{name:"phase42-frozen-client",enforce:"pre",load(id){
  if(id.replaceAll("\\\\","/").split("?")[0]===`${actual}/apps/mobile/src/shared/commerce/designerCartClient.ts`)
    return readFileSync(`${stage}/original/apps/mobile/src/shared/commerce/designerCartClient.ts`,"utf8");
}}], resolve:''')
(stage/'baseline.config.mts').write_text(base,encoding='utf-8')
entries=files+['apps/mobile/src/features/commerce/designerCartRemovalController.ts','apps/mobile/tests/designer-cart-removal-recovery.test.tsx']
for name in ['check-staged-types.cjs','check-staged-lint.cjs']:
    data=(prior/name).read_text(encoding='utf-8'); start=data.index('const entries = '); end=data.index(';',start)
    (stage/name).write_text(data[:start]+'const entries = '+repr(entries)+data[end:],encoding='utf-8')
runner=(prior/'run-staged.py').read_text(encoding='utf-8').replace('PHASE42_IMPL','PHASE43_IMPL').replace("['types', 'lint', 'unit']","['types', 'lint', 'unit', 'baseline']")
runner=runner.replace("if kind != 'unit' else", "if kind not in ['unit','baseline'] else").replace("str(stage / 'staged.config.mts')", "str(stage / ('baseline.config.mts' if kind=='baseline' else 'staged.config.mts'))")
(stage/'run-check.py').write_text(runner,encoding='utf-8')
