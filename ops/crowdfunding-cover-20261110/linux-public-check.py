import importlib.util,json,os,shutil,subprocess,hashlib
from pathlib import Path
cfg=json.loads(Path('/fixture/public-check-config.json').read_bytes())
assert any(line.split()[1:3]==['/srv','tmpfs'] for line in Path('/proc/mounts').read_text().splitlines())
proofs=[]
for name in ('before','after'):
 source=Path('/input-'+name);dest=Path(cfg[name])
 for p in source.rglob('*'):
  if p.is_file():
   target=dest/p.relative_to(source);target.parent.mkdir(parents=True,exist_ok=True,mode=0o755);target.write_bytes(p.read_bytes());target.chmod(0o444)
 (dest/'admission').mkdir(mode=0o755)
 if name=='before':
  gate=dest/'admission/open.json';gate.write_bytes(b'{"executionId":"34bcd68236c945dcaa6c181b1d505867","format":"ido-ai-admission-v1","open":true}\n');gate.chmod(0o444)
 program='import importlib.util,json;from pathlib import Path;p=Path('+repr(str(dest))+')/"runtime/linux-release.py";s=importlib.util.spec_from_file_location("runtime",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);r=m.verify_release_inputs("34bcd68236c945dcaa6c181b1d505867",'+repr(cfg['authority'])+');print(json.dumps(r.recheck()));r.close()'
 def identity():os.setgid(1000);os.setuid(1000)
 p=subprocess.run(['/usr/local/bin/python','-I','-B','-c',program],capture_output=True,text=True,preexec_fn=identity,timeout=30)
 assert p.returncode==0,p.stderr
 proof=json.loads(p.stdout);assert proof['status']=='public-release-inputs-verified' and proof['credentialsRead'] is False and proof['dockerActionsExecuted'] is False
 proofs.append(name)
job=Path('/var/tmp/ido-crowdfunding-api-20261110-v2');job.mkdir(mode=0o700)
receipt=job/'receipt.json';receipt.write_bytes(Path('/original-receipt.json').read_bytes());receipt.chmod(0o600)
s=importlib.util.spec_from_file_location('reader','/fixture/receipt-reader.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.RECEIPT_FOLDER=job.name
assert hashlib.sha256(m.read_image_receipt()).hexdigest()==cfg['receiptSha']
receipt.chmod(0o644)
try:m.read_image_receipt()
except ValueError:pass
else:raise AssertionError('unsafe receipt accepted')
print(json.dumps(dict(status='linux-public-inputs-and-receipt-reader-passed',runtimes=proofs,liveBaselineGateOpen=True,serviceUid=1000,stickyTmpAccepted=True,unsafeReceiptModeRejected=True,credentialsRead=False,serverChanged=False)))
