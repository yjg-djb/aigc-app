"""Correct the release contract without changing images, schema or allowance."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE='/srv/ido-mobile-candidate-v1/managed-system-models-20260923-v2'
AFTER='/srv/ido-mobile-candidate-v1/managed-system-models-20260923-v3'
PARENT='1c065f83eeb7c61dce3dec0f1b2325aea209b5391c23d28c4b52cc23810ab5ca'
API='sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
AGENT='sha256:d52d25e1d01b3d77027ab9bc75f0042eca043e7eabcbff2f2142aa16f2869211'
def require(ok):
    if ok is not True: raise ValueError('MODEL_CONTRACT_REPAIR_REFUSED')
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def pin(b):return dict(bytes=len(b),sha256=sha(b))

def derive(read,web_read=None):
    raw=read('ai-deployment-manifest.json');require(sha(raw)==PARENT)
    parent=json.loads(raw);require(parent['destination']==BEFORE)
    files={}
    for name,p in parent['files'].items():
        require(not PurePosixPath(name).is_absolute() and '..' not in PurePosixPath(name).parts and '\\' not in name)
        b=read(name);require(pin(b)==p)
        files[name]=b.replace(BEFORE.encode(),AFTER.encode()) if name.endswith(('.py','.json','.mjs')) and not name.startswith('management-web/') else b
    release=files['runtime/linux-release.py'].decode()
    nodes=[n for n in ast.walk(ast.parse(release)) if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='ROOT_PARTS' for t in n.targets)]
    require(len(nodes)==1 and ast.literal_eval(nodes[0].value)==('srv','ido-mobile-candidate-v1',PurePosixPath(BEFORE).name,'release'))
    files['runtime/linux-release.py']=release.replace(ast.get_source_segment(release,nodes[0].value),repr(('srv','ido-mobile-candidate-v1',PurePosixPath(AFTER).name,'release'))).encode()
    t=json.loads(files['runtime/linux-runtime-template.json']);env=t['compose']['services']['api']['environment']
    name='release/34bcd68236c945dcaa6c181b1d505867/designer-deployment-contract.json'
    contract=json.loads(files[name]);require(contract['sourceCommit']==env['APP_RELEASE_SHA'])
    contract['sourceCommit']=env['APP_RELEASE_SHA']
    files[name]=json.dumps(contract,separators=(',',':')).encode()
    env['DESIGNER_DEPLOYMENT_CONTRACT_SHA256']=sha(files[name])
    for launcher in t['launchers']:
        if launcher['name']=='designer-deployment-contract.json':launcher.update(pin(files[name]))
    files['runtime/linux-runtime-template.json']=canonical(t)
    old=parent['newTemplateSha256'].encode();require(files['runtime/linux-runtime.py'].count(old)==1)
    files['runtime/linux-runtime.py']=files['runtime/linux-runtime.py'].replace(old,sha(files['runtime/linux-runtime-template.json']).encode())
    result=copy.deepcopy(parent);result.update(destination=AFTER,parentManifestSha256=PARENT,oldTemplateSha256=parent['newTemplateSha256'],newTemplateSha256=sha(files['runtime/linux-runtime-template.json']),apiSourceCommit=env['APP_RELEASE_SHA'])
    result['contractRepair']=dict(originalManifest=PARENT,sourceCommit=env['APP_RELEASE_SHA'],contractSha256=sha(files[name]),imagesChanged=False)
    result['files']={n:pin(b) for n,b in sorted(files.items())};files['ai-deployment-manifest.json']=canonical(result)
    return files
