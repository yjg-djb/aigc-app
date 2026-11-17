import pathlib,sys,re
P=pathlib.Path(__file__).resolve().parent
mode=sys.argv[1];assert mode in ('old','final')
s=(P/'test_proof_scope_linux.py').read_text(encoding='utf8')
if mode=='old':s=re.sub(r'^names=.*$',"names=['test_owner_context_identity']",s,flags=re.M)
else:s=s.replace("names=['test_full_proof_scope'","names=['test_owner_context_identity','test_staged_batched_inspection','test_staged_runner','test_staged_database_observation','test_staged_promotion','test_staged_protocol','test_staged_runtime_derive','test_staged_systemd_db','test_full_proof_scope'")
s=s.replace('proof-scope-tests.stdout','owner-identity-'+mode+'.stdout').replace('proof-scope-tests.stderr','owner-identity-'+mode+'.stderr')
exec(compile(s,str(P/'test_proof_scope_linux.py'),'exec'))
