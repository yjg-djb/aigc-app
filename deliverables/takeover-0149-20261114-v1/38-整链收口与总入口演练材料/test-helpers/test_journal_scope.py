import base64,json,subprocess,uuid
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
D=['C:/Program Files/Docker/Docker/resources/bin/docker.exe','--context','desktop-linux']
source=(O/'journal-control.mjs').read_bytes();old=source.replace(b'34bcd68236c945dcaa6c181b1d505867',uuid.uuid4().hex.encode())
program="""import fs from 'node:fs';import assert from 'node:assert/strict';import crypto from 'node:crypto';
const v=JSON.parse(fs.readFileSync(0,'utf8'));for(const n of ['good','old'])fs.writeFileSync('/fixture/'+n+'.mjs',Buffer.from(v[n],'base64'),{mode:0o400});
const good=await import('/fixture/good.mjs'),old=await import('/fixture/old.mjs');
const env={ACCOUNT_DELETION_RECOVERY_REQUIRED:'true',ACCOUNT_DELETION_JOURNAL_DIRECTORY:'/var/lib/ido-account-deletion/journal',ACCOUNT_DELETION_JOURNAL_KEY_PATH:'/run/ido-account-deletion/key',ACCOUNT_DELETION_JOURNAL_SCOPE:crypto.createHash('sha256').update('ido-account-deletion-recovery-v1:34bcd68236c945dcaa6c181b1d505867').digest('hex')};
fs.mkdirSync(env.ACCOUNT_DELETION_JOURNAL_DIRECTORY,{mode:0o700});fs.writeFileSync(env.ACCOUNT_DELETION_JOURNAL_KEY_PATH,crypto.randomBytes(32).toString('base64'),{mode:0o400});
const first=await good.controlJournal('--initialize-baseline',env);
await assert.rejects(old.controlJournal('--check',env),/JOURNAL_CONTROL_BINDING_MISMATCH/);
const before=fs.readFileSync(env.ACCOUNT_DELETION_JOURNAL_DIRECTORY+'/baseline.coverage');const after=await good.controlJournal('--check',env);
assert.equal(after.initialized,false);assert.deepEqual(first.coverage,after.coverage);assert.deepEqual(first.checkpoint,after.checkpoint);assert.deepEqual(before,fs.readFileSync(env.ACCOUNT_DELETION_JOURNAL_DIRECTORY+'/baseline.coverage'));
console.log(JSON.stringify({status:'passed',oldFixtureRefused:'JOURNAL_CONTROL_BINDING_MISMATCH',fixedSourceChecksSameBaseline:true,baselineBytesUnchanged:true,syntheticKeyOnly:true}));"""
argv=D+['run','--rm','--pull=never','-i','--name','ido-journal-scope-check-'+uuid.uuid4().hex,'--network','none','--read-only','--user','1000:1000','--cap-drop','ALL','--security-opt','no-new-privileges','--log-driver','none']
for p in ['/fixture','/var/lib/ido-account-deletion','/run/ido-account-deletion']:argv+=['--tmpfs',p+':rw,noexec,nosuid,size=1m,uid=1000,gid=1000,mode=0700']
argv+=['--entrypoint','node','sha256:d4df9fab3e00817359dedaf863ae78c11995a3076e7fbc442c44cdb15f3e69c8','--input-type=module','-e',program]
r=subprocess.run(argv,input=json.dumps(dict(good=base64.b64encode(source).decode(),old=base64.b64encode(old).decode())).encode(),capture_output=True,timeout=60)
(P/'journal-scope-test.stdout').write_bytes(r.stdout);(P/'journal-scope-test.stderr').write_bytes(r.stderr)
print(r.stdout.decode());print(r.stderr.decode(errors='replace')[-1400:]);assert r.returncode==0
