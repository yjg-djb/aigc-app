PINS={'host-baseline.py': {'bytes': 19850, 'sha256': '1be80f988c873e18a39b4a5bff9b2c7204fae83517eb2e5d017e7ec4fc50c896'}, 'host_unit_control.py': {'bytes': 15149, 'sha256': '1e7da88c4f28d58c3dc6e398d0cab8d2a16e6185a76e4891e20d163f8e30468c'}, 'cooperative_unit_control.py': {'bytes': 19787, 'sha256': 'c2afdd9dd7a8e337006aeefcda63afe9bdfa47d723797beddfb7951960bec68e'}, 'maintenance_journal.py': {'bytes': 17735, 'sha256': '9dae726c7fed30219dc1d57a79064688966692710d52af47efb222fb94f9c677'}, 'test_host_baseline.py': {'bytes': 21563, 'sha256': '96931614cfcdc85da1d646c29ffdef6b6223efe1036043a49438f64a7ae279e3'}, 'old_runtime_resources.py': {'bytes': 14657, 'sha256': '1ba64f6635450c94007d0f3140a0545972665789cfd3423c425cba7b38527277'}, 'maintenance_flow.py': {'bytes': 15220, 'sha256': '53e84bb200db2a25f1497889e3a99e5fafab54f094c49999bda62449e8baf7d6'}}
import hashlib,json,os,pathlib,sys
assert os.geteuid()==0
root=pathlib.Path('/resource-source')
for name,pin in PINS.items():
 raw=(pathlib.Path('/resource-input')/name).read_bytes()
 assert len(raw)==pin['bytes'] and hashlib.sha256(raw).hexdigest()==pin['sha256']
 with (root/name).open('xb') as stream:stream.write(raw)
 (root/name).chmod(0o444)
sys.path.insert(0,str(root))
import old_runtime_resources as V
raw=(root/'test_host_baseline.py').read_text()
assert raw.count('return B.authenticate_details()')==1
raw=raw.replace('return B.authenticate_details()', 'return V.authenticated_runtime()')
assert raw.count('first = run()')==1
raw=raw.replace('first = run()', 'first = run(); assert first["files"] == after; assert first["root"] == B.RUNTIME')
scope={'__name__':'resource_baseline_fixture','__file__':'/input/test_host_baseline.py','V':V}
exec(compile(raw,'/input/test_host_baseline.py','exec'),scope)
scope['linux_fixture']()
