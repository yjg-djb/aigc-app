/** Seal a recovery for the exact unstarted-helper incident; no server evidence is synthesized. */
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const [revision,destination]=process.argv.slice(2);
if(!revision||!destination||existsSync(destination))throw Error('RECOVERY_EXPORT_ARGUMENTS');
const git=(...a)=>execFileSync('git',a,{cwd:root,maxBuffer:4_000_000,windowsHide:true});
const commit=git('rev-parse','--verify',revision+'^{commit}').toString().trim();
const blob=n=>git('show',commit+':ops/unified-release-20261107/'+n);
const sha=b=>createHash('sha256').update(b).digest('hex');
const schema=blob('schema.py');let source=blob('recover-created-helper.py').toString();
for(const [key,value] of Object.entries({SCHEMA_SOURCE:`__import__('base64').b64decode('${schema.toString('base64')}')`,SCHEMA_SHA:`'${sha(schema)}'`})){
 const marker=key+'=None';if(source.split(marker).length!==2)throw Error('RECOVERY_TEMPLATE_CHANGED');source=source.replace(marker,key+'='+value);
}
const raw=Buffer.from(source),packed=gzipSync(raw,{mtime:0});
const filename='unified-original-service-recovery-20261107-v1.py.gz',unit='ido-unified-recovery-'+commit.slice(0,12);
const old=git('show','1e13db80d8ea8b0b61654e43992a34efea4d9320:ops/creation-review32-release-20261106/prepare-switch.py').toString();
const start=old.indexOf("LAUNCH = '''")+12;let launcher=old.slice(start,old.indexOf("'''",start));
if(!launcher.startsWith('# 上传'))throw Error('RECOVERY_LAUNCH_TEMPLATE_CHANGED');
launcher=launcher.replace("compile(raw,'creation-review32-switch.py','exec')","compile(raw,'unified-original-service-recovery.py','exec')")
 .replace("str(folder/'run.py'),'{action}'","str(folder/'run.py')");
const fields={filename,unit,size:packed.length,size_plus:packed.length+1,packed_sha:sha(packed),raw_sha:sha(raw),status:'unified-original-service-recovery-launched',
 comment:'针对未启动的迁移辅助容器恢复旧服务。只读核对完整旧数据库结构后启动原版本，不迁移、不回灌数据库、不构建安装包。'};
launcher=launcher.replace(/\{([a-z_]+)\}/g,(_,k)=>{if(!(k in fields))throw Error('RECOVERY_LAUNCH_PLACEHOLDER');return fields[k];});
const result=`sudo -n systemctl show ${unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 20 /var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/${unit}/progress.log\n`;
mkdirSync(destination,{recursive:true});
for(const [name,bytes]of [[filename,packed],['01恢复原服务.txt',launcher],['02查看恢复结果.txt',result],['recovery-source.py',raw]])writeFileSync(join(destination,name),bytes,{flag:'wx'});
const report={format:'unified-created-helper-recovery-handoff-v1',controllerCommit:commit,filename,unit,archiveBytes:packed.length,archiveSha256:sha(packed),scriptSha256:sha(raw),
 originalControllerSha256:'f9c2b97ef6e727350e13b6c234552b9ca4dadefda1d932b181f00464b3d23273',serverExecution:'awaiting-operator',migrationExecuted:false,databaseRestore:false,mobileBuilds:0};
writeFileSync(join(destination,'recovery-handoff.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report));
