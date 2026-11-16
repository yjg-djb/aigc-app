"""Export the previously reviewed website and public-only recovery recipient."""
import ast,base64,gzip,hashlib,importlib.util,json,re
from pathlib import Path

def module(name,path):
 spec=importlib.util.spec_from_file_location(name,path);value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
def export(repo,stage,recipient_path):
 ops=repo/'ops/launch-release-20261112';M=module('web_export',ops/'management-web-derive.py')
 source=(repo/'.tmp/launch0149-management-20261114-v1/source/purchase-source-manifest.json').read_bytes()
 files=M.read_regular_tree(repo/'.tmp/launch0149-management-20261114-v1/web');M.verify_web(files,source,M.SOURCE_COMMIT)
 bundle=gzip.compress(M.canonical(dict(format='ido-launch0149-web-inputs-v1',sourceCommit=M.SOURCE_COMMIT,sourceManifest=base64.b64encode(source).decode(),files={n:base64.b64encode(b).decode() for n,b in sorted(files.items())})),mtime=0)
 target=stage/'release-prepare-inputs';target.mkdir(exist_ok=True);(target/'web.json.gz').write_bytes(bundle);(target/'recipient-public.json').write_bytes(recipient_path.read_bytes())
 pins={}
 for entry in ('host_api_image.py','host_agent_image.py'):
  raw=(ops/entry).read_bytes();tree=ast.parse(raw)
  values={n.targets[0].id:ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id in ('CODE_PINS','BASELINE_SHA')}
  for n,p in {**values['CODE_PINS'],'host-baseline.py':values['BASELINE_SHA']}.items():
   assert hashlib.sha256((ops/n).read_bytes()).hexdigest()==p
   assert n not in pins or pins[n]==p
   pins[n]=p
  pins[entry]=hashlib.sha256(raw).hexdigest()
 for name in ('release_prepare.py','runtime-derive.py','management-web-derive.py','journal-control.mjs','core_control_sources.py','maintenance_journal.py','cooperative_unit_control.py','host_unit_control.py','control-source-inputs/backup-source.py','retention_control_sources.py','control-source-inputs/retention-units.json','remaining_control_sources.py','full_host_controls.py','control-source-inputs/remaining-controls.json','production_maintenance_prefix.py','maintenance_flow.py','old_runtime_resources.py','root_template_handoff.py','stopped-template-handoff.py','staged-owner.py','staged-protocol.py','deployment_lease.py','staged-runtime-derive.py','staged-runner.py','production_release_context.py','production_owner_start.py','owner_unit_start.py','maintenance_owner_channel.py','staged_service_entry.py','production_business_continuation.py','maintenance_backup.py','maintenance_migration.py','migration-control.mjs','control-source-inputs/maintenance-daily-engine.py','control-source-inputs/maintenance-backup-engine.py','production_backup_custody.py','recovery_recipient.py','production_journal_recovery.py','host-journal-provision.py','production_owner_maintenance.py','production_owner_v2.py','production_release_finish.py','production_http_acceptance.py','release_activation.py','root_runtime_control.py','daily30-control.mjs','control-source-inputs/sealed-route-checks.py','runtime_guardian.py','runtime_guardian_entry.py','production_runtime_guardian.py','periodic_job_entry.py','periodic_job_actions.py','production_background_tasks.py','execution_bundle.py','host_execution_entry.py','host_execution_controller.py','windows_recovery_accept.py'):
  path=(stage if (stage/name).is_file() else ops)/name;pins[name]=hashlib.sha256(path.read_bytes()).hexdigest()
 paths=['api-image-inputs/api-candidate.json.gz','agent-image-inputs/candidate.json.gz','release-prepare-inputs/web.json.gz','release-prepare-inputs/recipient-public.json']
 inputs={}
 for name in paths:
  raw=((stage if name.startswith('release-prepare-inputs/') else ops)/name).read_bytes();inputs[name]=dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
 host=stage/'host_release_prepare.py';raw=host.read_text();raw=re.sub(r'^CODE_PINS = .*$', 'CODE_PINS = '+repr(dict(sorted(pins.items()))),raw,flags=re.M);raw=re.sub(r'^INPUT_PINS = .*$', 'INPUT_PINS = '+repr(inputs),raw,flags=re.M);host.write_text(raw,encoding='utf8',newline='\n')
 print(json.dumps(dict(status='release-prepare-inputs-exported',codeFiles=len(pins),webFiles=len(files),webCompressedBytes=len(bundle),publicOnly=True)))
if __name__=='__main__':
 import argparse
 p=argparse.ArgumentParser();p.add_argument('--repo',type=Path,required=True);p.add_argument('--stage',type=Path,required=True);p.add_argument('--recipient',type=Path,required=True);a=p.parse_args();export(a.repo,a.stage,a.recipient)
