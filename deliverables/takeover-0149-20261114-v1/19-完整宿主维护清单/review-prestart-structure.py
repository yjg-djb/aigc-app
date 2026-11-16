import ast,copy,hashlib,importlib.util,json,re
from pathlib import Path
P=Path(__file__).resolve().parent
REPO=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
OPS=REPO/'ops/launch-release-20261112'
receipt=json.loads((P/'18c-user-answer.json').read_bytes())
assert receipt['status']=='signer-boundary-observed' and receipt['blockers']==[] and receipt['snapshotStable']
spec=importlib.util.spec_from_file_location('review_remaining',OPS/'remaining_control_sources.py')
S=importlib.util.module_from_spec(spec);spec.loader.exec_module(S)
# Reproduce the reviewed semantic tree from public operational constants. Only
# the two label-assertion literals remain hashed: they are an additional guard,
# never an executable, path, permission, write target or subprocess argument.
template='''import json,os,stat,subprocess
from pathlib import Path
root=Path('/run/ido-alipay-signer')
if not root.exists():root.mkdir(mode=0o700)
st=root.lstat()
assert stat.S_ISDIR(st.st_mode) and st.st_uid==0 and stat.S_IMODE(st.st_mode)==0o700
folder=root/'socket'
if not folder.exists():
 folder.mkdir(mode=0o770)
 os.chmod(folder,0o770)
 os.chown(folder,10001,1000)
st=folder.lstat()
assert stat.S_ISDIR(st.st_mode) and st.st_uid==10001 and st.st_gid==1000 and stat.S_IMODE(st.st_mode)==0o770
data=json.loads(subprocess.run(['docker','inspect','ido-alipay-signer-20260910-v1'],check=True,capture_output=True).stdout)[0]
assert data['Config']['Labels'].get('LABEL_KEY')=='LABEL_VALUE'
assert not data['State']['Running']
sock=folder/'signer.sock'
if sock.exists():
 st=sock.lstat()
 assert stat.S_ISSOCK(st.st_mode) and st.st_uid==10001 and st.st_gid==1000
 sock.unlink()
'''
shape=S.structure(template.encode())
for value,replacement in (('LABEL_KEY','REDACTED:29:1d0df32da62b6d658a5c703c804ddb6b8f8644116a4f4caecf97fa31aea64346'),('LABEL_VALUE','REDACTED:11:77a572e893e6d484f8214b5f8e706c99f74d7d27dba42e1332fb25c950b40c9f')):
 old='REDACTED:'+str(len(value))+':'+S.sha(value.encode());assert shape.count(old)==1;shape=shape.replace(old,replacement)
assert shape==receipt['prestart']['structure']['redactedAst'],'REVIEWED_PRESTART_STRUCTURE'
print(json.dumps(dict(status='reviewed-prestart-structure-matches',sourceExecuted=False)))
