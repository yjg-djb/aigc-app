import base64,json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
raw=(P/'inspect_existing_export.py').read_bytes();compile(raw,'inspect_existing_export.py','exec')
script='SOURCE='+repr(base64.b64encode(raw).decode())+'\n'+r'''
import base64,json,pathlib,tempfile,os
g={'__name__':'test_existing_export'};exec(compile(base64.b64decode(SOURCE),'inspect_existing_export.py','exec'),g)
with tempfile.TemporaryDirectory(prefix='ido-export-check-',dir='/run') as temp:
 p=pathlib.Path(temp)/'export';cases=[]
 assert g['inspect'](p)['status']=='export-directory-absent';cases.append('absent')
 p.mkdir(mode=0o700)
 def put(n,b):
  f=p/n;f.write_bytes(b);f.chmod(0o600)
 put('authenticated-sources.zip',b'synthetic source')
 assert g['inspect'](p)['status']=='export-incomplete-no-receipt';cases.append('incomplete')
 put('immutable-images.tar',b'synthetic image')
 receipt={'format':'ido-0149-replica-input-export-v1','status':'exported','directory':str(g['TARGET']),'files':{n:g['verified_file'](p/n)[0] for n in ('authenticated-sources.zip','immutable-images.tar')},'authenticatedSourceFiles':1,'images':{'fixture':'synthetic'}}
 put('receipt.json',json.dumps(receipt).encode())
 assert g['inspect'](p)['status']=='existing-export-files-verified';cases.append('complete')
 put('immutable-images.tar',b'changed')
 try:g['inspect'](p);raise AssertionError('ACCEPTED_CORRUPTION')
 except ValueError as e:assert str(e)=='ARCHIVE_DIGEST';cases.append('corruption-refused')
 (p/'immutable-images.tar').unlink();(p/'immutable-images.tar').symlink_to('/etc/passwd')
 try:g['inspect'](p);raise AssertionError('ACCEPTED_SYMLINK')
 except ValueError as e:assert str(e)=='FILE_METADATA';cases.append('symlink-refused-without-read')
 (p/'immutable-images.tar').unlink()
 print(json.dumps({'status':'passed','syntheticCases':cases,'serverExportExamined':False,'temporaryFilesRemovedOnExit':True}))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=60)
(P/'existing-export-check.stdout').write_bytes(r.stdout);(P/'existing-export-check.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1200:]
v=json.loads(r.stdout);print(json.dumps(v))
command="sudo /usr/bin/python3 -I -B - <<'IDO_0149_EXISTING_EXPORT_READONLY'\n"+raw.decode()+"IDO_0149_EXISTING_EXPORT_READONLY\n"
(P/'38a-现有导出结果核对-只读-sudo.txt').write_text(command,encoding='utf8',newline='\n')
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/bin/bash','-n'],input=command.encode(),capture_output=True,timeout=30)
assert r.returncode==0,r.stderr.decode(errors='replace')[-600:]
(P/'existing-export-check.json').write_text(json.dumps(dict(**v,shellSyntaxVerified=True)),encoding='utf8')
