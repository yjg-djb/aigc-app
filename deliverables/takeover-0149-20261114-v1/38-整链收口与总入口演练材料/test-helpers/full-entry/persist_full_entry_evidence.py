"""Copy only public reports/code and the frozen formal bundle, never custody keys."""
import pathlib,json,hashlib,shutil,datetime
P=pathlib.Path(__file__).resolve().parent;R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
D=R/'deliverables/takeover-0149-20261114-v1/38-整链收口与总入口演练材料'
def copy(source,target):
 raw=source.read_bytes();target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(raw)
def jsonwrite(path,value):path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n',encoding='utf8',newline='\n')
for f in (P/'candidate-owner-diagnostic-v2').rglob('*'):
 if f.is_file():copy(f,D/'candidate-owner-diagnostic'/f.relative_to(P/'candidate-owner-diagnostic-v2'))
business=P/'full-cleanup-retest/cross-os-8e62867dd4d147ffbeaaea0d4d88d86e'
for n in ('validation.json','stdout.bin','stderr.bin','exchange/linux-report.json','exchange/linux-accepted.json','exchange/maintenance-records.json','exchange/recovery-stages.json','owner-start-f945c0e2dc98482fbe207d66e53b2bc5/proof.json'):
 f=business/n
 if f.is_file():copy(f,D/'runs/full-cleanup-retest'/n)
for f in (business/'exchange').glob('formal-timings*.json'):copy(f,D/'runs/full-cleanup-retest/exchange'/f.name)
attempts=[]
for folder in sorted(P.glob('full-host-entry-*')):
 if not folder.is_dir():continue
 target=D/'runs'/folder.name
 for name in ('install.json','latest.json','accepted.json','terminal.json','validation.json','observer-timeline.jsonl','independent-stop-verification.json','independent-stop-verification.stderr'):
  f=folder/name
  if f.is_file():copy(f,target/name)
 if (folder/'validation.json').exists():
  v=json.loads((folder/'validation.json').read_bytes());attempts.append(dict(run=folder.name,status=v['status'],wholePackageRehearsal=v['wholePackageRehearsal'],cleanupConfirmed=v.get('cleanupConfirmed'),code=v.get('code'),operation=v.get('entryInstall',{}).get('operationId'),bundleSha256=v.get('bundleSha256'),independentStoppedResourcesVerified=(folder/'independent-stop-verification.json').exists()))
 else:attempts.append(dict(run=folder.name,status='running',wholePackageRehearsal=False))
for name in ('entry-fix-install.json','entry-sandbox-controls.json','entry-sandbox-controls-fixed.json','entry-controls-probe.json','entry-crypto-check.json','entry-crypto-install.stdout','entry-fix-linux-test.stdout','entry-fix-linux-test.stderr','entry-hook-and-local-reset.stdout','entry-dns-tools.json','entry-dns-repair.json','entry-old-observation.json','entry-volume-binding.stdout','entry-public-mounts.stdout'):
 f=P/name
 if f.is_file():copy(f,D/'local-replica/full-entry'/name)
for name in ('public-rebinding.json',):copy(P/'full-entry-public-bound-v19'/name,D/'local-replica/full-entry'/name)
for name in ('lease-scope-linux-test.stdout','lease-scope-linux-test.stderr','partial-attempt-observation.json','entry-performance-stop.json','lease-scope-bundle-install.json'):
 copy(P/name,D/'local-replica/full-entry'/name)
copy(P/'host-controls-d1ab2ba04f3f4a2bbee23d11364ea7ba/proof.json',D/'local-replica/full-entry/lease-scope-host-controls-proof.json')
copy(P/'host-controls-a5b6bae683c94340b7c634cc06823ed2/proof.json',D/'local-replica/full-entry/control-batch-host-controls-proof.json')
copy(P/'host-controls-30284008a53b4588be30499e20c30685/proof.json',D/'local-replica/full-entry/cooperative-scope-host-controls-proof.json')
for name in ('cooperative-scope-linux-test.stdout','cooperative-scope-linux-test.stderr','entry-cooperative-performance-stop.json','entry-cooperative-retirement.json','cooperative-live-observation.json','cooperative-scope-bundle-install.json'):
 copy(P/name,D/'local-replica/full-entry'/name)
for name in ('entry-unbatched-performance-stop.json','entry-partial-fences-retirement.json','control-batch-bundle-install.json'):
 copy(P/name,D/'local-replica/full-entry'/name)
for name in ('replica_exec.py','run_full_host_entry.py','rebind_public_fixture.py','prepare_entry_transport.py','seed_entry_databases.py','bind_seeded_volumes.py','complete_old_public_mounts.py','install_replica_dns_tools.py','repair_replica_dns.py','install_replica_crypto.py','probe_entry_controls.py','probe_sandbox_controls.py','test_entry_fix_linux.py','install_entry_fix_bundle.py','complete_hook_and_reset_local_attempt.py','persist_full_entry_evidence.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
for name in ('resource-scope-linux-test.stdout','resource-scope-linux-test.stderr','resource-scope-first.stderr','resource-scope-first.stdout','resource-scope-source-review.json','resource-scope-bundle-install.json','entry-handoff-timeout-retirement.json','fixture-provider-expiry-recovery.json','local-harness-lifetime.json','failed-handoff-fixture-cleanup.json','inspect_after_handoff.stdout','resource-scope-commit.json'):
 f=P/name
 if f.is_file():copy(f,D/'local-replica/full-entry'/name)
for folder in P.glob('root-handoff-*'):
 for name in ('proof.json','stdout.bin','stderr.bin'):
  f=folder/name
  if f.is_file():copy(f,D/'local-replica/full-entry'/folder.name/name)
for name in ('owner-scope-root-tests.stdout','owner-scope-root-tests.stderr','owner-start-scope-first.stderr','owner-scope-root-tests-first.stderr','owner-scope-root-tests-missing-mjs.stderr','stop-peer-identity.json','stop-peer-identity-first.stderr','owner-start-scope-commit.json','entry-owner-dependency-retirement.json','entry-owner-dependency-retirement.stderr','owner-start-scope-bundle-install.json','inspect_current_owner_start.stdout','inspect_owner_start_failure.stdout','inspect_recovery_refusal.stdout','posthandoff-reset-inspection.json','local-fault-cold-baseline.json'):
 f=P/name
 if f.is_file():copy(f,D/'local-replica/full-entry'/name)
for name in ('test_stop_peer_identity.py','test_owner_scope_root_files.py','retire_local_owner_dependency_failure.py','inspect_posthandoff_reset.py','package_owner_start_scope.py','install_owner_start_scope_bundle.py','verify_full_entry_stopped_resources.py','save_local_fault_baseline.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
for name in ('journal-predicate-root-tests.stdout','journal-predicate-root-tests.stderr','journal-predicate-old-reproduction.stdout','journal-predicate-old-reproduction.stderr','journal-scope-commit.json','entry-startup-wait-retirement.json','journal-scope-bundle-install.json','inspect_owner_failure_h.stdout','startup-wait-reset-inspection.json'):
 copy(P/name,D/'local-replica/full-entry'/name)
for name in ('test_journal_predicate_root_files.py','test_journal_predicate_old.py','retire_local_startup_wait_failure.py','package_journal_scope.py','install_journal_scope_bundle.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
for name in ('owner-failure-diagnostic-tests.stdout','owner-failure-diagnostic-tests.stderr','owner-failure-diagnostic-tests-missing-fixture.stdout','owner-failure-diagnostic-tests-missing-fixture.stderr','owner-failure-diagnostic-tests-missing-node.stdout','owner-failure-diagnostic-tests-missing-node.stderr','owner-diagnostic-commit.json','entry-journal-owner-retirement.json','owner-diagnostic-v2-bundle-install.json','inspect_current_journal_owner.stdout','journal-owner-reset-inspection.json'):
 copy(P/name,D/'local-replica/full-entry'/name)
for name in ('test_owner_failure_diagnostic.py','retire_local_journal_owner_failure.py','package_owner_diagnostic_v2.py','install_owner_diagnostic_v2_bundle.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
formal=json.loads((P/'candidate-owner-diagnostic-v2/artifact.json').read_bytes())
scope=dict(format='ido-0149-actual-entry-local-scope-v1',recordedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),formalManifestSha256=formal['manifestSha256'],formalArchiveSha256=formal['archiveSha256'],fixtureManifestSha256=hashlib.sha256((P/'full-entry-public-bound-v19/bundle/manifest.json').read_bytes()).hexdigest(),sourceFixCommit=json.loads((P/'owner-diagnostic-commit.json').read_bytes())['commit'],businessSourceCommit=formal['businessSourceCommit'],fixtureDifferences=['synthetic credentials, certificates and local Windows DPAPI recipient','public authority, recipient and corresponding derived digest bindings','explicit Node TLS/DNS prefix adds synthetic CA and maps only two fixture hostnames; certificate checks retained','isolated nspawn filesystem/network/Docker and synthetic external storage provider'],realOldSixServices=True,entryMainExecuted=True,attempts=attempts,wholePackageRehearsal=any(x['wholePackageRehearsal'] and x.get('independentStoppedResourcesVerified') and x.get('bundleSha256')==hashlib.sha256((P/'full-entry-public-bound-v19/bundle/manifest.json').read_bytes()).hexdigest() for x in attempts),deploymentReady=False,serverActions=0,productionDatabaseWrites=0,paidCalls=0,mobileBuilds=0,productionRecipientUsed=False)
jsonwrite(D/'local-replica/full-entry/scope.json',scope)
inventory={}
for f in D.rglob('*'):
 if f.is_file() and f.name!='evidence-inventory.json':
  raw=f.read_bytes();inventory[f.relative_to(D).as_posix()]=dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
jsonwrite(D/'evidence-inventory.json',inventory)
print(json.dumps(dict(status='public-entry-evidence-saved',attempts=attempts,files=len(inventory),productionEvidence=False)))
