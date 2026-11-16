"""Read only the previously observed signer boundary and two certbot unit files.

Base contains the pinned 18a safe reader, never runs its inventory collector.
No credential/environment files, Docker exec, script execution or mutations.
Unknown string literals in prestart source are represented only by their hash.
"""
import ast,copy,hashlib,json,os,re,shlex,socket,sys,time
from pathlib import Path

UNIT='/etc/systemd/system/ido-alipay-signer.service'
UNIT_SHA='ec9d3cfbcacd2442d4be39eacd5239eb970fc04efce3c3fcd2df6d0530d97712'
CERTBOT={'/usr/lib/systemd/system/certbot.service':'84505b13e5ea5e382b285cbbbe239de9e37af279a22234fc30a2ff897ae6f211','/usr/lib/systemd/system/certbot.timer':'c93a2347a3d8a526daf8fda2dd59297fac3f96030872c2fee246a80a0445a40d'}
PINNED_EXEC={'ExecStart':'17071b49f4b8f75f62095b45bfa0eabefe3c4b2fdf2c3b5e95de1523ab245595','ExecStartPre':'6a85e4f7a00a0c19b46ced4c32d113533b696453167154caecb3b861230db17d','ExecStop':'c14508c55266c636ccb1df6448a7abed37887f6f17f7d9b503a28d219be7b3fe'}

def require(ok,code):
 if ok is not True:raise ValueError('SIGNER_BOUNDARY_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def path_literal(s):return type(s) is str and len(s)<=256 and re.fullmatch(r'/[A-Za-z0-9_./-]+',s) is not None and '..' not in Path(s).parts

def unit_commands(raw):
 require(type(raw) is bytes and len(raw)==725 and sha(raw)==UNIT_SHA,'UNIT_CHANGED')
 rows={}
 for line in raw.decode().splitlines():
  if line.startswith('Exec'):
   key,sep,value=line.partition('=');require(sep=='=' and key not in rows,'UNIT_COMMANDS');rows[key]=shlex.split(value)
 require(set(rows)==set(PINNED_EXEC),'UNIT_COMMAND_SET')
 start=rows['ExecStart'];stop=rows['ExecStop'];pre=rows['ExecStartPre']
 require(len(start)==4 and start[:2]==['/usr/bin/docker','start'] and start[2] in ('-a','--attach') and re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]{0,127}',start[3]) is not None,'START_GRAMMAR')
 require(len(stop)==5 and stop[:2]==['/usr/bin/docker','stop'] and stop[2] in ('-t','--time') and stop[3].isdigit() and 0<int(stop[3])<=30 and stop[4]==start[3],'STOP_GRAMMAR')
 require(len(pre)==4 and pre[:3]==['/usr/bin/python3','-I','-B'] and path_literal(pre[3]) and pre[3].endswith('.py'),'PRESTART_GRAMMAR')
 return rows,start[3],pre[3]

def source_structure(raw):
 require(type(raw) is bytes and 0<len(raw)<=65536,'PRESTART_SIZE')
 tree=ast.parse(raw);nodes=list(ast.walk(tree));require(len(nodes)<=6000,'AST_LIMIT')
 # Redact EVERY string/byte constant, including apparently harmless paths.
 # No source literal, docstring, environment value or private-key text escapes.
 class Redact(ast.NodeTransformer):
  def visit_Constant(self,node):
   if node.value is not None and type(node.value) is not bool:
    data=node.value.encode() if isinstance(node.value,str) else node.value if isinstance(node.value,bytes) else repr(node.value).encode()
    return ast.copy_location(ast.Constant(value='REDACTED:'+str(len(data))+':'+sha(data)),node)
   return node
 sanitized=Redact().visit(copy.deepcopy(tree));shape=ast.dump(sanitized,include_attributes=False)
 require(len(shape.encode())<=65536,'AST_OUTPUT_LIMIT')
 return dict(bytes=len(raw),sha256=sha(raw),nodeCount=len(nodes),literalValuesReturned=False,redactedAst=shape,sourceExecuted=False)

def public_atom(s):
 if type(s) is str and (path_literal(s) or s in ('node','python3','-I','-B','-u','--','--import','--no-warnings','--disable-warning')):return s
 return dict(redacted=True,sha256=sha(canonical(s)))

def container_projection(value,name):
 require(type(value) is list and len(value)==1,'INSPECT_SHAPE');v=value[0]
 require(v['Name']=='/'+name and re.fullmatch('[a-f0-9]{64}',v['Id']) is not None and re.fullmatch('sha256:[a-f0-9]{64}',v['Image']) is not None,'CONTAINER_ID')
 c=v['Config'];h=v['HostConfig'];state=v['State'];mounts=v['Mounts']
 require(len(mounts)<=16 and len(c.get('Env') or [])<=128 and len(h.get('Devices') or [])<=16 and len(c.get('Cmd') or [])<=64 and len(c.get('Entrypoint') or [])<=64,'INSPECT_LIMIT')
 envnames=[]
 for item in c.get('Env') or []:
  name0=item.partition('=')[0];require(re.fullmatch('[A-Za-z_][A-Za-z0-9_]{0,127}',name0) is not None,'ENV_NAME');envnames.append(name0)
 mountrows=[]
 for m in mounts:
  require(path_literal(m['Source']) and path_literal(m['Destination']),'MOUNT_PATH')
  mountrows.append({k:m.get(k) for k in ('Type','Source','Destination','RW','Propagation')})
 # Docker's Mounts list can be emitted in a different order on each inspect.
 # Compare the full mount records as a set with unique destinations. Keep argv,
 # security options and every mount property exact; do not ignore real changes.
 require(len({m['Destination'] for m in mountrows})==len(mountrows),'DUPLICATE_MOUNT_DESTINATION')
 mountrows.sort(key=canonical)
 # Whitelist isolation fields; no Config.Env values, labels, auth, logs or files.
 fields=('Privileged','ReadonlyRootfs','NetworkMode','PidMode','IpcMode','CapAdd','CapDrop','SecurityOpt','RestartPolicy','AutoRemove','DeviceRequests')
 isolation={k:h.get(k) for k in fields}
 isolation['SecurityOpt']=[x if x in ('no-new-privileges','no-new-privileges:true') else dict(redacted=True,sha256=sha(canonical(x))) for x in h.get('SecurityOpt') or []]
 isolation['DeviceRequests']=dict(count=len(h.get('DeviceRequests') or []),sha256=sha(canonical(h.get('DeviceRequests'))))
 require(len(canonical(isolation))<=8192,'ISOLATION_LIMIT')
 return dict(id=v['Id'],image=v['Image'],name=v['Name'],running=state['Running'],status=state['Status'],pid=state['Pid'],restartCount=v['RestartCount'],isolation=isolation,mounts=mountrows,devices=[dict(PathOnHost=d.get('PathOnHost'),PathInContainer=d.get('PathInContainer'),CgroupPermissions=d.get('CgroupPermissions')) for d in h.get('Devices',[])],entrypoint=[public_atom(a) for a in c.get('Entrypoint') or []],command=[public_atom(a) for a in c.get('Cmd') or []],user=public_atom(c.get('User','')),environmentNames=sorted(envnames),environmentValuesReturned=False,labelsReturned=False,contentsAuthenticated=False)

def compare_containers(before,after):
 """Only compares the public whitelist projection; never a deployment grant."""
 fields=sorted(k for k in set(before)|set(after) if before.get(k)!=after.get(k))
 return dict(stable=not fields,changedFields=fields,beforeSha256=sha(canonical(before)),afterSha256=sha(canonical(after)),mountOrderCanonicalized=True,commandOrderPreserved=True,completeContainerConfigurationCompared=False)

def collect(B):
 require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]==B.HOST,'WRONG_HOST')
 B.DEADLINE=time.monotonic()+60;B.COMMANDS=0;reads={};start=B.now()
 def read(p):
  raw,meta=B.read_file(p);reads[p]=(raw,meta);return raw,meta
 unit,unitmeta=read(UNIT);commands,name,prepath=unit_commands(unit)
 live=B.commands('ido-alipay-signer.service')
 for key in B.EXEC:
  expected=PINNED_EXEC.get(key)
  require(len(live[0][key])==(1 if expected else 0),'LIVE_COMMAND_SET')
  if expected:require(live[0][key][0]['configurationSha256']==expected,'LIVE_COMMAND_CHANGED')
 pre,meta=read(prepath);structure=source_structure(pre)
 before=B.unit_state('ido-alipay-signer.service')
 inspected=json.loads(B.run(['/usr/bin/docker','inspect','--type','container',name]));container=container_projection(inspected,name)
 certbot={}
 for p,digest in CERTBOT.items():
  raw,metadata=read(p);require(sha(raw)==digest,'CERTBOT_CHANGED')
  # Exact files from 18a; no Environment/credential directives observed there.
  for line in raw.decode().splitlines():
   if '=' in line:require(line.split('=',1)[0] in ('Description','Documentation','Type','ExecStart','PrivateTmp','OnCalendar','Persistent','RandomizedDelaySec','WantedBy'),'CERTBOT_DIRECTIVE')
  certbot[p]=dict(metadata=metadata,content=raw.decode())
 for p,(raw,metadata) in reads.items():require(B.read_file(p)==(raw,metadata),'FILE_CHANGED')
 require(before==B.unit_state('ido-alipay-signer.service') and live==B.commands('ido-alipay-signer.service'),'UNIT_SNAPSHOT_CHANGED')
 after=container_projection(json.loads(B.run(['/usr/bin/docker','inspect','--type','container',name])),name)
 comparison=compare_containers(container,after)
 result=dict(format='ido-launch0149-signer-boundary-observation-v1',status='signer-boundary-observed' if comparison['stable'] else 'observed-with-blockers',evidenceScope='unit-files-prestart-structure-container-isolation-metadata',startedAt=start,completedAt=B.now(),unit=unitmeta,commands=commands,prestart=dict(path=prepath,metadata=meta,structure=structure),container=container,certbot=certbot,containerComparison=comparison,snapshotStable=comparison['stable'],sourceAuthenticated=False,completeHostWriterClosure=False,deploymentReady=False,credentialFilesOpened=0,environmentFilesOpened=0,servicesChanged=False,filesWritten=0,databaseWrites=0,paidCalls=0,dockerCommands=2,scriptBodiesExecuted=0,blockers=[])
 if not comparison['stable']:
  result['code']='SIGNER_BOUNDARY_CONTAINER_CHANGED';result['containerAfter']=after
  result['blockers']=[dict(code=result['code'],changedFields=comparison['changedFields'])]
 return result

def main(B):
 try:
  require(sys.argv[1:]==['collect'],'ARGUMENTS');result=collect(B)
 except Exception as e:
  msg=str(e);code=msg if re.fullmatch('[A-Z0-9_]{1,100}',msg) else type(e).__name__
  result=dict(format='ido-launch0149-signer-boundary-observation-v1',status='refused',code=code,sourceAuthenticated=False,deploymentReady=False,servicesChanged=False,filesWritten=0,databaseWrites=0,credentialFilesOpened=0,environmentFilesOpened=0)
 raw=canonical(result)+b'\n';require(len(raw)<=131072,'RESULT_LIMIT')
 output=globals().get('_DETAIL_OUTPUT_FD',1)
 while raw:
  n=os.write(output,raw);require(n>0,'WRITE');raw=raw[n:]
