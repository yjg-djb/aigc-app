"""Login webpage and theme successor of the fixed live 0138 runtime. No activation."""
import argparse
import ast
import copy
import hashlib
import json
from pathlib import Path, PurePosixPath

BEFORE='/srv/ido-mobile-candidate-v1/store-onboarding-web-20260922-v2'
AFTER='/srv/ido-mobile-candidate-v1/management-login-20260922-v1'
PARENT='5c6aace29a40afda101391a11c5a4e8cd35876a68efab7c283e8b84ad21eff6e'
OLD_WEB='9b274251a8db54c1300fd5c83033370efb8c4a5b165eff093c29b2ff5115eb96'
NEW_WEB='0789eb48f7982b43b9a4ca8c9206fd3d8af01e94428c0bd9573e3a0ead57d4f9'
MANIFEST='ai-deployment-manifest.json'
TEMPLATE='runtime/linux-runtime-template.json'
EDGE='release/34bcd68236c945dcaa6c181b1d505867/remote-edge.mjs'


def require(ok):
    if ok is not True: raise ValueError('ONBOARDING_WEB_DERIVATION_REFUSED')


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
def spec(raw): return {'bytes':len(raw),'sha256':sha(raw)}


def derive(read,web_read,theme_read):
    parent_raw=read(MANIFEST); require(sha(parent_raw)==PARENT)
    parent=json.loads(parent_raw)
    require(parent['destination']==BEFORE and parent['schema']=='0138_designer_order_intents' and len(parent['files'])==87)
    old={}
    for name,pin in parent['files'].items():
        path=PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name and ':' not in name and str(path)==name)
        old[name]=read(name); require(spec(old[name])==pin)
    web_raw=web_read('management-web-manifest.json'); require(sha(web_raw)==NEW_WEB)
    web=json.loads(web_raw); prior_web=json.loads(old['management-web/management-web-manifest.json'])
    require(sha(old['management-web/management-web-manifest.json'])==OLD_WEB)
    require(web['format']==prior_web['format'] and web['origin']==prior_web['origin'] and web['basePath']==prior_web['basePath'] and web['environment']==prior_web['environment'])
    new_web={'management-web-manifest.json':web_raw}
    for f in web['files']:
        name=f['path']; p=PurePosixPath(name)
        require(not p.is_absolute() and '..' not in p.parts and '\\' not in name and ':' not in name and str(p)==name and name not in new_web)
        raw=web_read(name); require(spec(raw)=={'bytes':f['bytes'],'sha256':f['sha256']}); new_web[name]=raw
    def relocate(raw): return raw.replace(BEFORE.encode(),AFTER.encode())
    files={n:relocate(raw) if n.endswith(('.py','.mjs','.json')) else raw for n,raw in old.items() if not n.startswith('management-web/')}
    # linux-release stores the release root as path components, so replacing
    # the full absolute path alone does not relocate its openat traversal.
    old_parts=repr(('srv','ido-mobile-candidate-v1',PurePosixPath(BEFORE).name,'release'))
    release=files['runtime/linux-release.py'].decode()
    targets=[node for node in ast.walk(ast.parse(release)) if isinstance(node,ast.Assign)
             and any(isinstance(t,ast.Name) and t.id=='ROOT_PARTS' for t in node.targets)]
    require(len(targets)==1 and ast.literal_eval(targets[0].value)==ast.literal_eval(old_parts))
    literal=ast.get_source_segment(release,targets[0].value)
    require(release.count(literal)==1)
    release=release.replace(literal,repr(('srv','ido-mobile-candidate-v1',PurePosixPath(AFTER).name,'release')))
    files['runtime/linux-release.py']=release.encode()
    require(all(PurePosixPath(BEFORE).name.encode() not in raw for raw in files.values()))
    require(files[EDGE].count(OLD_WEB.encode())==1)
    files[EDGE]=files[EDGE].replace(OLD_WEB.encode(),NEW_WEB.encode())
    source=files['runtime/linux-start.py'].decode()
    old_specs={n.removeprefix('management-web/'):spec(raw) for n,raw in old.items() if n.startswith('management-web/')}
    literals=[]
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node,ast.Dict): continue
        try: value=ast.literal_eval(node)
        except (ValueError,TypeError): continue
        if value==old_specs: literals.append(ast.get_source_segment(source,node))
    require(len(literals)==1 and source.count(literals[0])==1)
    source=source.replace(literals[0],repr({n:spec(raw) for n,raw in sorted(new_web.items())}))
    files['runtime/linux-start.py']=source.encode()
    template=json.loads(files[TEMPLATE]); before=json.loads(relocate(old[TEMPLATE]))
    theme_files={
        'ido-theme.properties':'theme.properties',
        'ido-login.ftl':'login.ftl', 'ido-login.css':'resources/css/ido-login.css',
        'ido-messages-zh-CN.properties':'messages/messages_zh_CN.properties',
        'ido-messages-en.properties':'messages/messages_en.properties',
        'ido-login.js':'resources/js/ido-login.js'}
    release=PurePosixPath(EDGE).parent
    for name,relative in theme_files.items(): files[str(release/name)]=theme_read(relative)
    changed=[]
    for launcher in template['launchers']:
        if launcher['name']=='remote-edge.mjs' or launcher['name'] in theme_files:
            launcher.update(spec(files[str(release/launcher['name'])])); changed.append(launcher['name'])
    require(set(changed)=={'remote-edge.mjs', *[n for n in theme_files if n!='ido-login.js']})
    template['launchers'].append({'name':'ido-login.js',**spec(files[str(release/'ido-login.js')])})
    template['compose']['services']['identity']['volumes'].append({
        'type':'bind','source':str(PurePosixPath(AFTER)/release/'ido-login.js'),
        'target':'/opt/keycloak/themes/ido-consumer/login/resources/js/ido-login.js',
        'read_only':True,'bind':{'create_host_path':False}})
    restored=copy.deepcopy(template); restored['launchers']=before['launchers']
    restored['compose']['services']['identity']['volumes'].pop()
    require(restored==before)
    # Only a public readonly theme-script mount is added; images, database volumes, authentication policy and startup proofs are unchanged.
    files[TEMPLATE]=canonical(template)
    require(files['runtime/linux-runtime.py'].count(parent['newTemplateSha256'].encode())==1)
    files['runtime/linux-runtime.py']=files['runtime/linux-runtime.py'].replace(parent['newTemplateSha256'].encode(),sha(files[TEMPLATE]).encode())
    files.update({'management-web/'+n:raw for n,raw in new_web.items()})
    result={**copy.deepcopy(parent),'destination':AFTER,'parentManifestSha256':PARENT,
            'oldTemplateSha256':parent['newTemplateSha256'],'newTemplateSha256':sha(files[TEMPLATE])}
    result['managementIntegration']['webManifestSha256']=NEW_WEB
    result['managementLoginUpdate']={'sourceCommit':web['sourceCommit'],'schemaChanged':False,'imagesChanged':False,'loginPolicyChanged':False,'paidCalls':0,'deploymentReady':False}
    result['files']={n:spec(raw) for n,raw in sorted(files.items())}
    files[MANIFEST]=canonical(result)
    for name,raw in files.items():
        if name.endswith('.py'): compile(raw,name,'exec')
    return files


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('source','web','theme','output'): parser.add_argument('--'+name,type=Path,required=True)
    args=parser.parse_args(); source=args.source.resolve(); web=args.web.resolve(); output=args.output.resolve()
    require(not output.exists() and not output.is_relative_to(source) and not output.is_relative_to(web))
    def read(root,name):
        p=root/name; require(p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(root)); return p.read_bytes()
    result=derive(lambda n:read(source,n),lambda n:read(web,n),lambda n:read(args.theme.resolve(),n))
    require(result==derive(lambda n:read(source,n),lambda n:read(web,n),lambda n:read(args.theme.resolve(),n)))
    for name,raw in result.items():
        p=output/name;p.parent.mkdir(parents=True,exist_ok=True)
        with p.open('xb') as stream: stream.write(raw)
    print(json.dumps({'status':'derived-not-activated','files':len(result),'manifestSha256':sha(result[MANIFEST]),'templateSha256':sha(result[TEMPLATE]),'destination':AFTER}))
