// Offline executable-bundle regression. Synthetic local TLS only; no API peer.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const [bundle, mode, indexPin] = process.argv.slice(2);
const frame = JSON.parse(await readFile('/fixtures/test-frame.json', 'utf8'));
const child = spawn(process.execPath, [bundle], { stdio:['pipe','pipe','pipe'] });
let output = '', errors = '';
child.stdout.on('data', b => { output += b; });
child.stderr.on('data', b => { errors += b; });
const closed = new Promise(resolve => child.once('close', code => resolve(code)));
const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
child.stdin.end(JSON.stringify(frame));
try {
  if (mode === 'reject') {
    assert.equal(await closed, 1);
    assert.equal(errors, 'MANAGEMENT_EDGE_START_FAILED\n');
    assert(!output.includes('CANDIDATE_EDGE_READY'));
    console.log(JSON.stringify({case:bundle,status:'expected-management-rejection'}));
  } else {
    for (let i=0;i<100 && !output.includes('CANDIDATE_EDGE_READY') && child.exitCode===null;i++)
      await new Promise(r=>setTimeout(r,50));
    assert(output.includes('CANDIDATE_EDGE_READY'), errors);
    const get = path => new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:8443,path,servername:'staging.fcztcx.com',
        headers:{host:'staging.fcztcx.com'},ca:frame.certificate,method:'GET'}, res=>{
          const parts=[];res.on('data',b=>parts.push(b));res.on('end',()=>resolve({
            code:res.statusCode,body:Buffer.concat(parts),headers:res.headers}));
        });req.on('error',reject);req.end();
    });
    for(const path of ['/manage/','/manage/store/orders','/manage/platform/users']) {
      const res=await get(path);assert.equal(res.code,200);
      assert.equal(createHash('sha256').update(res.body).digest('hex'), indexPin);
      assert.equal(res.headers['cache-control'],'no-store');
    }
    assert.equal((await get('/manage/management-web-manifest.json')).code,404);
    assert.equal((await get('/mobile-candidate/app-api/api/orders')).code,503);
    child.kill('SIGTERM');assert.equal(await closed,0);assert.equal(errors,'');
    console.log(JSON.stringify({case:bundle,status:'tls-and-management-pass',closedAdmission:503}));
  }
} finally {
  clearTimeout(timer);if(child.exitCode===null) child.kill('SIGKILL');await closed;
}
