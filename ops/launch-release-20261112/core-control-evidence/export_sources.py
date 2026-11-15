"""Export reviewed original source, never execute a historical deployment."""
import ast,gzip,hashlib,importlib.util,json,subprocess,types
from pathlib import Path

repo=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');stage=Path(__file__).absolute().parent
def load(path,name):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
B=load(repo/'ops/launch-release-20261112/host-baseline.py','export_B')
entry=gzip.decompress((repo/'deliverables/creation-display-release-20261111-v2/sealed-entry-v2.py.gz').read_bytes());assert B.sha(entry)==B.ENTRY_SHA
E=B.module('export_entry',entry,B.ENTRY);_,_,_,U,_=B.nested_chain(B.bundle(E)['switch-creation.py']);_,payload=U.payload()
commit='05acd84fef5c30fe127f8c8d16ac541a3faa9830'
source=subprocess.check_output(['git','show',commit+':ops/database-backup-20261109/backup.py'],cwd=repo)
inputs=stage/'control-source-inputs';inputs.mkdir(exist_ok=True);(inputs/'backup-source.py').write_bytes(source)
assert source.replace(b'\r\n',b'\n')==(repo/'deliverables/takeover-0149-20261114-v1/17-验证附件/writer-inventory/source-snapshots/backup-source.py').read_bytes().replace(b'\r\n',b'\n')
# Fixture originals must match the historical baseline unit pins before use.
binding=next(ast.literal_eval(n.value) for n in ast.parse(payload['mobile-candidate/session-review-runtime-binding.py']).body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='BASELINE' for t in n.targets))
unit_source=(repo/'ops/mobile-candidate/linux-service.py').read_bytes();node=next(n for n in ast.parse(unit_source).body if isinstance(n,ast.FunctionDef) and n.name=='render')
scope=dict(RUNTIME=types.SimpleNamespace(identifier=lambda x:None,digest=lambda x:None),MAIN='ido-mobile-candidate-v1.service',RECOVERY='ido-mobile-candidate-v1-recovery.service',RUNNER='/usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/runtime/linux-runner.py')
exec(compile(ast.Module(body=[node],type_ignores=[]),'/fixture-unit-render.py','exec'),scope)
old='9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
units=scope['render'](B.ID,old)
theme_source=(repo/'ops/mobile-login-theme/scripts/install-candidate-update.py').read_bytes();node=next(n for n in ast.parse(theme_source).body if isinstance(n,ast.FunctionDef) and n.name=='dropins')
env=dict(DEST=Path('/srv/ido-mobile-candidate-v1/login-theme-20260909-v2'),MAIN=scope['MAIN'],RECOVERY=scope['RECOVERY'],ID=B.ID)
exec(compile(ast.Module(body=[node],type_ignores=[]),'/fixture-theme-render.py','exec'),env);themes=env['dropins'](old)
fixture={}
for name,value in units.items():
 raw=value.encode();assert B.sha(raw)==binding[name]['unit'],(name,B.sha(raw));assert B.sha(themes[name])==binding[name]['theme'],(name,B.sha(themes[name]),binding[name]['theme'])
 fixture['/etc/systemd/system/'+name]=raw;fixture['/etc/systemd/system/'+name+'.d/80-ido-login-theme.conf']=themes[name]
import base64
(stage/'fixture-original-units.json').write_text(json.dumps({k:base64.b64encode(v).decode() for k,v in fixture.items()},sort_keys=True)+'\n')
report=dict(format='ido-launch0149-control-source-export-v1',backupSourceCommit=commit,backupSourceSha256=B.sha(source),backupModuleSha256=B.sha(payload['management/backup-rehearsal.py']),historicalPublisherSha256=B.ENTRY_SHA,fixtureOriginalUnitFiles=len(fixture),fixtureUnitPinsMatched=True,serverCommands=0)
(stage/'source-export.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
