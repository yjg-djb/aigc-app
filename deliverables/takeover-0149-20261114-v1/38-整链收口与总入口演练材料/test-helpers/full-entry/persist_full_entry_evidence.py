"""Copy only public reports/code and the frozen formal bundle, never custody keys."""
import pathlib,json,hashlib,shutil,datetime
P=pathlib.Path(__file__).resolve().parent;R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
D=R/'deliverables/takeover-0149-20261114-v1/38-整链收口与总入口演练材料'
def copy(source,target):
 raw=source.read_bytes()
 if target.is_file() and target.read_bytes()==raw:return
 target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(raw)
def jsonwrite(path,value):path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n',encoding='utf8',newline='\n')
def stopped_verified(folder,v):
 try:proof=json.loads((folder/'independent-stop-verification.json').read_bytes())
 except (FileNotFoundError,ValueError):return False
 return proof.get('status')=='actual-stopped-resources-verified' and proof.get('operationId')==v.get('entryInstall',{}).get('operationId') and all(proof.get(k) is True for k in ('backgroundUnitsStopped','applicationContainersAbsent','applicationNetworksAbsent','originalVolumesRetained','admissionClosed','ownerStateStable'))
for f in (P/'candidate-resource-batch-v1').rglob('*'):
 if f.is_file():copy(f,D/'candidate-resource-batch'/f.relative_to(P/'candidate-resource-batch-v1'))
for f in (P/'candidate-owner-identity-v1').rglob('*'):
 if f.is_file():copy(f,D/'candidate-owner-identity'/f.relative_to(P/'candidate-owner-identity-v1'))
for f in (P/'candidate-runtime-loader-v1').rglob('*'):
 if f.is_file():copy(f,D/'candidate-runtime-loader'/f.relative_to(P/'candidate-runtime-loader-v1'))
for name in ('local-storage-recovery.json','runtime-loader-commit.json','runtime-loader-old.stderr','runtime-loader-final.stderr','runtime-loader-bundle-install.json','inspect_recovery_attempt_p.stdout','inspect_guardian_transition.stdout','inspect_owner_q.stdout','start_recovered_old_services_q.stdout','retire_storage_failure_in_copy_q.stdout'):
 copy(P/name,D/'local-replica/full-entry'/name)
for f in (P/'candidate-guardian-order-v1').rglob('*'):
 if f.is_file():copy(f,D/'candidate-guardian-order'/f.relative_to(P/'candidate-guardian-order-v1'))
for n in ('guardian-order-commit.json','guardian-order-final.stderr','guardian-order-bundle-install.json','entry-guardian-wait-retirement.json'):
 copy(P/n,D/'local-replica/full-entry'/n)
for f in (P/'candidate-custody-read-v1').rglob('*'):
 if f.is_file():copy(f,D/'candidate-custody-read'/f.relative_to(P/'candidate-custody-read-v1'))
for n in ('inspect_custody_s.stdout','inspect_owner_s.stdout','same-bundle-fault-summary.json','inspect_owner_r.stdout','inspect_custody_r.stdout','profile_read_paths_r.stdout','entry-custody-read-retirement.json','custody-read-bundle-install.json','custody-read-commit.json','custody-read-final.stderr'):
 copy(P/n,D/'local-replica/full-entry'/n)
for f in (P/'candidate-custody-validation-v1').rglob('*'):
 if f.is_file():copy(f,D/'candidate-custody-validation'/f.relative_to(P/'candidate-custody-validation-v1'))
for n in ('custody-validation-first.stderr','custody-validation-final.stderr','custody-validation-commit.json','entry-custody-validation-retirement.json','custody-validation-bundle-install.json'):
 copy(P/n,D/'local-replica/full-entry'/n)
business=P/'full-cleanup-retest/cross-os-8e62867dd4d147ffbeaaea0d4d88d86e'
for n in ('validation.json','stdout.bin','stderr.bin','exchange/linux-report.json','exchange/linux-accepted.json','exchange/maintenance-records.json','exchange/recovery-stages.json','owner-start-f945c0e2dc98482fbe207d66e53b2bc5/proof.json'):
 f=business/n
 if f.is_file():copy(f,D/'runs/full-cleanup-retest'/n)
for f in (business/'exchange').glob('formal-timings*.json'):copy(f,D/'runs/full-cleanup-retest/exchange'/f.name)
attempts=[]
for folder in sorted(P.glob('full-host-entry-*')):
 if not folder.is_dir():continue
 target=D/'runs'/folder.name
 for name in ('restore-target-inspect.json','restore-target-cleanup.json','post-cleanup-independent-stop.json','business-timeline.jsonl','failed-run-independent-stop.json','install.json','latest.json','accepted.json','terminal.json','validation.json','observer-timeline.jsonl','independent-stop-verification.json','independent-stop-verification.stderr','fault-designation.json','fault-baseline.json','fault-injection.json','fault-verification.json','cold-fixture-restore.json','postpass-retirement.json','phase-counter-observations.jsonl','fixture-lifetime-adjustment.json','prepare-fault-retirement.json'):
  f=folder/name
  if f.is_file():copy(f,target/name)
 if (folder/'validation.json').exists():
  v=json.loads((folder/'validation.json').read_bytes());attempts.append(dict(run=folder.name,status=v['status'],wholePackageRehearsal=v['wholePackageRehearsal'],cleanupConfirmed=v.get('cleanupConfirmed'),code=v.get('code'),operation=v.get('entryInstall',{}).get('operationId'),bundleSha256=v.get('bundleSha256'),independentStoppedResourcesVerified=stopped_verified(folder,v)))
 else:attempts.append(dict(run=folder.name,status='running',wholePackageRehearsal=False))
for name in ('entry-fix-install.json','entry-sandbox-controls.json','entry-sandbox-controls-fixed.json','entry-controls-probe.json','entry-crypto-check.json','entry-crypto-install.stdout','entry-fix-linux-test.stdout','entry-fix-linux-test.stderr','entry-hook-and-local-reset.stdout','entry-dns-tools.json','entry-dns-repair.json','entry-old-observation.json','entry-volume-binding.stdout','entry-public-mounts.stdout'):
 f=P/name
 if f.is_file():copy(f,D/'local-replica/full-entry'/name)
for name in ('public-rebinding.json',):copy(P/'full-entry-public-bound-v29'/name,D/'local-replica/full-entry'/name)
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
for name in ('startup-channel-scope-tests.stdout','startup-channel-scope-tests.stderr','startup-channel-final-11.stdout','startup-channel-final-11.stderr','startup-channel-old-reproduction.stdout','startup-channel-old-reproduction.stderr','startup-channel-old-reproduction-initial.stdout','startup-channel-old-reproduction-initial.stderr','startup-channel-scope-commit.json','entry-startup-diagnostic-retirement.json','startup-context-bundle-install.json','inspect_diagnostic_owner_j.stdout'):
 copy(P/name,D/'local-replica/full-entry'/name)
for name in ('test_startup_channel_scope.py','test_startup_channel_old.py','test_startup_channel_final.py','retire_local_startup_diagnostic_failure.py','package_startup_context.py','install_startup_context_bundle.py','inspect_diagnostic_owner_j.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
for name in ('run-request-old-reproduction.stdout','run-request-old-reproduction.stderr','run-request-scope-commit.json','idle-pulse-commit.json','entry-run-request-retirement.json','run-request-v2-bundle-install.json','inspect_startup_owner_k.stdout','final-request-provider-lifetime.json'):
 f=P/name
 if f.is_file():copy(f,D/'local-replica/full-entry'/name)
for name in ('test_run_request_scope_linux.py','test_run_request_old.py','retire_local_run_request_failure.py','package_run_request.py','finish_run_request_scope.py','install_run_request_v2_bundle.py','inject_full_entry_fault.py','prepare_fault_runner.py','run_full_host_entry_fault.py','verify_full_entry_fault.py','fault-runner-derivation.json'):
 copy(P/name,D/'test-helpers/full-entry'/name)
for name in ('proof-scope-tests.stdout','proof-scope-tests.stderr','proof-scope-initial-232.stdout','proof-scope-initial-232.stderr','proof-scope-commit.json','proof-scope-bundle-install.json','entry-proof-scope-retirement.json','inspect_request_owner_l.stdout','authorization-read-cost.stdout'):
 copy(P/name,D/'local-replica/full-entry'/name)
for name in ('test_proof_scope_linux.py','package_commit_proof_scope.py','install_proof_scope_bundle.py','retire_local_request_budget_failure.py','inspect_entry_reset_inputs.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
for name in ('resource-batch-tests.stdout','resource-batch-tests.stderr','batched-inspection-tests.stdout','batched-inspection-tests.stderr','resource-batch-initial-fixture-failure.stdout','resource-batch-initial-fixture-failure.stderr','resource-batch-fixture-import-failure.stdout','resource-batch-fixture-import-failure.stderr','resource-batch-sql-fixture-failure.stdout','resource-batch-sql-fixture-failure.stderr','resource-batch-commit.json','resource-batch-bundle-install.json','entry-resource-batch-retirement.json','inspect_request_owner_m.stdout','batched-docker-reads.json'):
 copy(P/name,D/'local-replica/full-entry'/name)
for name in ('test_resource_batch_linux.py','verify_batched_docker_reads.py','package_commit_resource_batch.py','install_resource_batch_bundle.py','retire_local_resource_check_timeout.py','probe_active_entry_phase.py','restore_local_cold_volumes_after_pass.py','retire_local_after_pass.py','retire_local_prepare_fault.py','record_fixture_reload_order.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
copy(P/'fault-fixture-lifetimes.json',D/'local-replica/full-entry/fault-fixture-lifetimes.json')
copy(P/'local-storage-incident.json',D/'local-replica/full-entry/local-storage-incident.json')
for name in ('owner-identity-old.stdout','owner-identity-old.stderr','owner-identity-final.stdout','owner-identity-final.stderr','owner-identity-test-fixture-failure.stdout','owner-identity-test-fixture-failure.stderr','owner-identity-runtime-fixture-failure.stdout','owner-identity-runtime-fixture-failure.stderr','owner-identity-commit.json','owner-identity-bundle-install.json','entry-owner-identity-retirement.json','entry-owner-identity-retirement-initial.stdout','entry-owner-identity-retirement-initial.stderr','identity-stop-observation.json'):
 f=P/name
 if f.is_file():copy(f,D/'local-replica/full-entry'/name)
for name in ('test_owner_identity_linux.py','package_commit_owner_identity.py','install_owner_identity_bundle.py','retire_local_owner_identity_failure.py','inspect_identity_stop.py','summarize_same_bundle_faults.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
formal=json.loads((P/'candidate-custody-validation-v1/artifact.json').read_bytes())
scope=dict(format='ido-0149-actual-entry-local-scope-v1',recordedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),formalManifestSha256=formal['manifestSha256'],formalArchiveSha256=formal['archiveSha256'],fixtureManifestSha256=hashlib.sha256((P/'full-entry-public-bound-v29/bundle/manifest.json').read_bytes()).hexdigest(),sourceFixCommit=json.loads((P/'custody-validation-commit.json').read_bytes())['commit'],businessSourceCommit=formal['businessSourceCommit'],fixtureDifferences=['synthetic credentials, certificates and local Windows DPAPI recipient','public authority, recipient and corresponding derived digest bindings','explicit Node TLS/DNS prefix adds synthetic CA and maps only two fixture hostnames; certificate checks retained','isolated nspawn filesystem/network/Docker and synthetic external storage provider'],realOldSixServices=True,entryMainExecuted=True,attempts=attempts,wholePackageRehearsal=any(x['wholePackageRehearsal'] and x.get('independentStoppedResourcesVerified') and x.get('bundleSha256')==hashlib.sha256((P/'full-entry-public-bound-v29/bundle/manifest.json').read_bytes()).hexdigest() for x in attempts),deploymentReady=False,serverActions=0,productionDatabaseWrites=0,paidCalls=0,mobileBuilds=0,productionRecipientUsed=False)
jsonwrite(D/'local-replica/full-entry/scope.json',scope)
for name in ('build_local_duration_fixture.py','run_duration_fixture.py'):
 copy(P/name,D/'test-helpers/full-entry'/name)
copy(P/'inspect_t_finish.stdout',D/'runs/full-host-entry-f94277132e4e49ef8552e6db4ff417fa/restore-target-inventory.json')
copy(P/'duration-host-entry-02cffd66165f4878a012c180e3a601e9/retirement.json',D/'local-replica/duration-measurement/observer-retirement.json')
for case in P.glob('duration-host-entry-*'):
 for name in ('install.json','duration-timeline.jsonl','validation.json','independent-stop-verification.json','duration-result.json'):
  f=case/name
  if f.is_file():copy(f,D/'local-replica/duration-measurement'/case.name/name)
inventory={}
for f in D.rglob('*'):
 if f.is_file() and f.name!='evidence-inventory.json':
  raw=f.read_bytes();inventory[f.relative_to(D).as_posix()]=dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
jsonwrite(D/'evidence-inventory.json',inventory)
print(json.dumps(dict(status='public-entry-evidence-saved',attempts=attempts,files=len(inventory),productionEvidence=False)))
