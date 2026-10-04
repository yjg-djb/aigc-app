import hashlib, json, pathlib, subprocess
stage=pathlib.Path(__file__).parent
actual=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
source='apps/mobile/src/features/commerce/DesignerOrderPanel.tsx'
(stage/'original'/source).parent.mkdir(parents=True,exist_ok=True)
(stage/'original'/source).write_bytes((actual/source).read_bytes())
head=subprocess.check_output(['git','-c',f'safe.directory={actual}','rev-parse','HEAD'],cwd=actual,text=True).strip()
(stage/'source-provenance.json').write_text(json.dumps({'baseHead':head,'source':source,'sha256':hashlib.sha256((actual/source).read_bytes()).hexdigest()},indent=2)+'\n')
config=(stage.parent/'uiux42-phase42'/'baseline.config.mts').read_text().replace('uiux42-phase42','uiux42-phase44').replace('designer-cart-recovery.test.tsx','designer-order-cart-cleanup.test.tsx')
(stage/'baseline.config.mts').write_text(config)
runner=(stage.parent/'uiux42-phase42'/'run-staged.py').read_text().replace("['types', 'lint', 'unit', 'mobile-types']", "['types', 'lint', 'unit', 'mobile-types', 'baseline']").replace("if kind != 'unit' else", "if kind not in ['unit', 'baseline'] else").replace("stage / 'staged.config.mts'", "stage / ('baseline.config.mts' if kind == 'baseline' else 'staged.config.mts')").replace('PHASE42_IMPL','PHASE44_IMPL')
(stage/'run.py').write_text(runner)
