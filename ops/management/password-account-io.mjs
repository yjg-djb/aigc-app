/** Linux private-container I/O. One fixed loopback service and a root-only
 * journal supplied by the maintenance host. No passwords are journalled.
 */
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createAccountTargets, passwordAccount } from './password-account-plan.mjs';

const ensure = ok => { if (!ok) throw Error('ACCOUNT_PRIVATE_IO_REFUSED'); };

export async function readAccountFrame(stream, reconcileOnly=false) {
  let size = 0; const parts = [];
  const timer = setTimeout(() => stream.destroy(Error('ACCOUNT_FRAME_TIMEOUT')), 5000);
  try {
    for await (const part of stream) { parts.push(part); size += part.length; ensure(size <= 8192); }
    const bytes = Buffer.concat(parts);
    try {
      const frame = JSON.parse(bytes.toString('utf8'));
      ensure(Object.keys(frame).sort().join(',') === (reconcileOnly?'adminName,input,secret':'adminName,input,passwords,secret'));
      ensure(typeof frame.adminName === 'string' && /^alipay-recovery-[a-f0-9]{24}$/u.test(frame.adminName));
      ensure(typeof frame.secret === 'string' && /^[a-f0-9]{64}$/u.test(frame.secret));
      const targets = createAccountTargets(frame.input);
      if (!reconcileOnly) {
        ensure(Object.keys(frame.passwords).sort().join(',') === 'consumer,platform,store');
        for (const target of targets) passwordAccount(target, frame.passwords[target.domain]);
      }
      return frame;
    } finally { bytes.fill(0); }
  } finally { clearTimeout(timer); for (const part of parts) part.fill(0); }
}

export function accountTransport(fetcher = fetch) {
  return async (path, method='GET', data, token, form=false) => {
    ensure(/^\/(admin|realms)\//u.test(path) && !/[\r\n\\]/u.test(path) && !path.includes('..'));
    const response = await fetcher(`http://127.0.0.1:8080${path}`, { method, redirect:'error',
      signal:AbortSignal.timeout(8000), headers:{ ...(token ? {Authorization:`Bearer ${token}`} : {}),
        ...(data === undefined ? {} : {'Content-Type':form?'application/x-www-form-urlencoded':'application/json'}) },
      ...(data === undefined ? {} : {body:form?new URLSearchParams(data).toString():JSON.stringify(data)}) });
    if (!response.ok) { await response.body?.cancel(); return {status:response.status}; }
    let size = 0; const chunks = [];
    if (response.body) for await (const chunk of response.body) {
      size += chunk.byteLength; ensure(size <= 1048576); chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return {status:response.status,value:raw?JSON.parse(raw):undefined};
  };
}

/** Open an existing host-created 0700 root-owned directory; never make a new
 * directory or follow a symlink. An existing run marker prohibits replay.
 */
export async function privateAccountJournal(path, input, adminName, reconcileOnly=false) {
  ensure(process.platform === 'linux' && process.getuid() === 0);
  const directory = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const info = await directory.stat();
    ensure(info.isDirectory() && info.uid === 0 && (info.mode & 0o777) === 0o700);
    const targets = createAccountTargets(input);
    const root = `/proc/self/fd/${directory.fd}`;
    async function persist(name, value) {
      const file = await open(`${root}/${name}`, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { await file.writeFile(JSON.stringify(value)+'\n'); await file.sync(); }
      finally { await file.close(); }
      await directory.sync();
    }
    async function read(name) {
      let file;
      try { file = await open(`${root}/${name}`,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
      catch(error) { if(error.code==='ENOENT')return null; throw error; }
      try {
        const info=await file.stat();
        ensure(info.isFile() && info.uid===0 && info.nlink===1 && (info.mode&0o777)===0o600 && info.size>0 && info.size<=1048576);
        const raw=await file.readFile('utf8');
        const after=await file.stat();
        ensure(info.size===after.size && info.mtimeMs===after.mtimeMs && info.ctimeMs===after.ctimeMs);
        return JSON.parse(raw);
      } finally {await file.close();}
    }
    const run={format:'ido-password-accounts-v1', adminName, targets};
    const recoveryName = reconcileOnly ? `recovery-${randomUUID()}` : null;
    if(reconcileOnly) {
      ensure(isDeepStrictEqual(await read('run.json'),run));
      await persist(`${recoveryName}-intent.json`,{format:'ido-password-accounts-recovery-v1',adminName,mode:'observe-and-revoke'});
    } else await persist('run.json',run);
    return {
      async claim(intent) {
        ensure(!reconcileOnly);
        const target = targets.find(item => item.realm === intent.realm);
        ensure(target !== undefined);
        const profile = intent.operation === 'make-email-optional';
        if (profile) ensure(target.domain === 'consumer' && intent.maximumUpdates === 1);
        else ensure(intent.username === target.username && intent.maximumCreates === 1);
        await persist(profile?'consumer-profile-intent.json':`${target.domain}-create-intent.json`, intent);
        return true;
      },
      async readClaim(name) {
        ensure(reconcileOnly && ['consumer-profile-intent.json','consumer-create-intent.json','store-create-intent.json','platform-create-intent.json'].includes(name));
        return read(name);
      },
      receipt: value => persist(reconcileOnly?`${recoveryName}-receipt.json`:'receipt.json', value),
      close: () => directory.close(),
    };
  } catch (error) { await directory.close(); throw error; }
}
