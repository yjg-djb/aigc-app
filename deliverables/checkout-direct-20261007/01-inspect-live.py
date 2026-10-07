"""Read-only inventory for the existing mobile-candidate checkout service.
No service start/stop, source write, SQL, secret/env read, or payment calls.
Run on the existing host with: python3 01-inspect-live.py
"""
import datetime, hashlib, json, os, pathlib, re, subprocess, sys
DEPLOYMENT='34bcd68236c945dcaa6c181b1d505867'
ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'}
def docker(*args):
    r=subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*args],capture_output=True,text=True,timeout=30,env=ENV)
    if r.returncode or len(r.stdout)>524288: raise RuntimeError('DOCKER_READ_FAILED')
    return r.stdout
fmt='{"id":{{json .Id}},"image":{{json .Image}},"name":{{json .Name}},"running":{{json .State.Running}},"workingDir":{{json .Config.WorkingDir}},"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}'
# Read bytes without importing/evaluating any application source.
source_reader=r'''
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const files=['server/context/commerce.ts','server/storage/postgres/commerce-repository.ts','server/orchestration/commerce-service.ts','server/api/routes/commerce-routes.ts','server/bootstrap.mjs','server/api/routes/system-routes.mjs','package.json','pnpm-lock.yaml'];
const output={workingDir:process.cwd(),files:[]};
for(const file of files){const name=path.resolve(file);if(!fs.existsSync(name)){output.files.push({path:file,missing:true});continue;}
const stat=fs.lstatSync(name);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>5000000)throw Error('SOURCE_FILE_INVALID');
const b=fs.readFileSync(name),s=b.toString('utf8');output.files.push({path:file,bytes:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex'),...(file.endsWith('commerce.ts')?{directCheckoutGuardPresent:s.includes('function isDirectCheckout('),directSourcePresent:/body\.source\s*===\s*["']direct["']/.test(s)}:{})});}
console.log(JSON.stringify(output));
'''
def main():
    ids=docker('ps','-a','--filter','label=io.ido.mobile-candidate-deployment='+DEPLOYMENT,'--format','{{.ID}}').splitlines()
    if not ids or len(ids)>20 or any(not re.fullmatch('[a-f0-9]{12,64}',v) for v in ids): raise RuntimeError('DEPLOYMENT_NOT_FOUND_OR_AMBIGUOUS')
    items=[]
    for cid in ids:
        item=json.loads(docker('inspect','--type','container','--format',fmt,cid))
        if item['deployment']!=DEPLOYMENT: raise RuntimeError('DEPLOYMENT_CHANGED')
        if item['role']=='api' and item['running']: item['source']=json.loads(docker('exec',cid,'node','--input-type=commonjs','-e',source_reader))
        items.append(item)
    if sum(i['role']=='api' and i['running'] for i in items)!=1: raise RuntimeError('RUNNING_API_NOT_UNIQUE')
    public_files=[]
    folder=pathlib.Path('/srv/ido-mobile-candidate-v1/purchase-edge-repair-20261006-v1')
    if folder.is_dir() and not folder.is_symlink():
        for file in sorted(folder.iterdir()):
            if file.is_symlink() or not file.is_file() or file.suffix != '.py' or file.stat().st_size>2000000: continue
            if any(word in file.name.lower() for word in ('secret','credential','token','private','key')): continue
            public_files.append({'name':file.name,'bytes':file.stat().st_size,'sha256':hashlib.sha256(file.read_bytes()).hexdigest()})
    print(json.dumps({'scope':'checkout-direct-readonly-inventory','observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'deployment':DEPLOYMENT,'containers':items,'runtimeDirectory':str(folder),'runtimeFileDigests':public_files,'serviceChanged':False,'databaseRead':False,'secretsRead':False,'paymentCalled':False},indent=2))
if __name__=='__main__':
    try:main()
    except Exception as error:
        print(json.dumps({'status':'read-failed','code':str(error) if isinstance(error,RuntimeError) else type(error).__name__,'serviceChanged':False}),file=sys.stderr);sys.exit(1)

