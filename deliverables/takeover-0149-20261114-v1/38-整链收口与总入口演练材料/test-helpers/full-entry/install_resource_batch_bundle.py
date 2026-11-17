import pathlib
P=pathlib.Path(__file__).resolve().parent
s=(P/'install_proof_scope_bundle.py').read_text(encoding='utf8')
s=s.replace('full-entry-public-bound-v23','full-entry-public-bound-v24').replace('entry-proof-scope-retirement.json','entry-resource-batch-retirement.json').replace('proof-scope-bundle-install.json','resource-batch-bundle-install.json')
exec(compile(s,str(P/'install_proof_scope_bundle.py'),'exec'))
