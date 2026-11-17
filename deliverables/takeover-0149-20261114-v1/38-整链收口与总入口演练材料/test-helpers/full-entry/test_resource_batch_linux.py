import pathlib
P=pathlib.Path(__file__).resolve().parent
s=(P/'test_proof_scope_linux.py').read_text(encoding='utf8')
s=s.replace("names=['test_full_proof_scope'","names=['test_staged_batched_inspection','test_staged_runner','test_staged_database_observation','test_staged_promotion','test_staged_protocol','test_staged_runtime_derive','test_staged_systemd_db','test_full_proof_scope'")
s=s.replace('proof-scope-tests.stdout','resource-batch-tests.stdout').replace('proof-scope-tests.stderr','resource-batch-tests.stderr')
exec(compile(s,str(P/'test_proof_scope_linux.py'),'exec'))
