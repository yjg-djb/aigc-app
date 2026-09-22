"""Pure fixed theme-only successor. Keeps web bytes, images and identity data."""
import ast,copy,hashlib,json
from pathlib import PurePosixPath
BEFORE='/srv/ido-mobile-candidate-v1/management-login-20260922-v1'
AFTER='/srv/ido-mobile-candidate-v1/phone-login-20260922-v1'
PARENT='b2921a1a9c9834f1fd28ede3ce7058bce770fbdc2628d57dc6a8fbc976163e91'
SOURCE='be3003e19'
THEME={'theme.properties':'ido-theme.properties','login.ftl':'ido-login.ftl','resources/css/ido-login.css':'ido-login.css','messages/messages_zh_CN.properties':'ido-messages-zh-CN.properties','messages/messages_en.properties':'ido-messages-en.properties','resources/js/ido-login.js':'ido-login.js'}
MANIFEST='ai-deployment-manifest.json';TEMPLATE='runtime/linux-runtime-template.json'
RELEASE='release/34bcd68236c945dcaa6c181b1d505867/'
def require(value):
 if value is not True:raise ValueError('PHONE_LOGIN_DERIVATION_REFUSED')
def sha(raw):return hashlib.sha256(raw).hexdigest()
def spec(raw):return {'bytes':len(raw),'sha256':sha(raw)}
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode()
def derive(read,web_read,theme_read):
 raw=read(MANIFEST);require(sha(raw)==PARENT);parent=json.loads(raw)
 require(parent['destination']==BEFORE and parent['schema']=='0138_designer_order_intents' and len(parent['files'])==88)
 old={}
 for name,pin in parent['files'].items():
  p=PurePosixPath(name);require(not p.is_absolute() and '..' not in p.parts and '\\' not in name and ':' not in name and str(p)==name)
  old[name]=read(name);require(spec(old[name])==pin)
 files={name:raw if name.startswith('management-web/') else raw.replace(BEFORE.encode(),AFTER.encode()) for name,raw in old.items()}
 # Public web artifacts are retained byte-for-byte; still bind caller's web input.
 require(all(web_read(name.removeprefix('management-web/'))==raw for name,raw in old.items() if name.startswith('management-web/')))
 release=files['runtime/linux-release.py'].decode()
 nodes=[n for n in ast.walk(ast.parse(release)) if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='ROOT_PARTS' for t in n.targets)]
 require(len(nodes)==1 and ast.literal_eval(nodes[0].value)==('srv','ido-mobile-candidate-v1',PurePosixPath(BEFORE).name,'release'))
 literal=ast.get_source_segment(release,nodes[0].value);require(release.count(literal)==1)
 files['runtime/linux-release.py']=release.replace(literal,repr(('srv','ido-mobile-candidate-v1',PurePosixPath(AFTER).name,'release'))).encode()
 for relative,name in THEME.items():files[RELEASE+name]=theme_read(relative)
 template=json.loads(files[TEMPLATE]);baseline=copy.deepcopy(template);changed=[]
 for launcher in template['launchers']:
  if launcher['name'] in THEME.values():launcher.update(spec(files[RELEASE+launcher['name']]));changed.append(launcher['name'])
 require(set(changed)==set(THEME.values()) and len(changed)==len(THEME))
 restored=copy.deepcopy(template);restored['launchers']=baseline['launchers'];require(restored==baseline)
 files[TEMPLATE]=canonical(template)
 require(files['runtime/linux-runtime.py'].count(parent['newTemplateSha256'].encode())==1)
 files['runtime/linux-runtime.py']=files['runtime/linux-runtime.py'].replace(parent['newTemplateSha256'].encode(),sha(files[TEMPLATE]).encode())
 result={**copy.deepcopy(parent),'destination':AFTER,'parentManifestSha256':PARENT,'oldTemplateSha256':parent['newTemplateSha256'],'newTemplateSha256':sha(files[TEMPLATE])}
 result['phoneLoginUpdate']={'sourceCommit':SOURCE,'schemaChanged':False,'imagesChanged':False,'accountsChanged':False,'authenticationPolicyChanged':False,'paidCalls':0}
 result['files']={name:spec(raw) for name,raw in sorted(files.items())};files[MANIFEST]=canonical(result)
 for name,raw in files.items():
  if name.endswith('.py'):compile(raw,name,'exec')
 return files
