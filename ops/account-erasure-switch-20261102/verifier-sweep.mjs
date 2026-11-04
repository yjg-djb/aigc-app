// Calls every exported verify* function under /app/server (storage/postgres, candidates, context) against the
// database and prints pass/fail per function. Read-only by design of the verifiers; run before and after install.
import pg from 'pg';
import {readdir} from 'node:fs/promises';
const c=new pg.Client({host:'127.0.0.1',user:'postgres',database:'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'});
await c.connect();
const db={query:(s,p)=>c.query(s,p),run:async f=>{await c.query('begin');try{const r=await f(db);await c.query('rollback');return r;}catch(e){await c.query('rollback');throw e;}},health:async()=>true};
const out={};
for(const dir of ['/app/server/storage/postgres','/app/server/candidates','/app/server/context','/app/server/orchestration']){
  let names=[];try{names=(await readdir(dir)).filter(n=>n.endsWith('.ts')&&!n.endsWith('.d.ts'));}catch{continue;}
  for(const n of names){
    let m;try{m=await import(dir+'/'+n);}catch(e){continue;}
    for(const [k,f] of Object.entries(m)){
      if(typeof f!=='function'||!/^verify/.test(k)||f.length>2)continue;
      const key=dir.split('/').pop()+'/'+n+':'+k;
      try{
        await c.query('begin read only');
        await Promise.race([f(db),new Promise((_,r)=>setTimeout(()=>r(Error('TIMEOUT')),15000))]);
        out[key]='ok';
      }catch(e){out[key]='FAIL '+String(e?.code??e?.message??e).slice(0,80);}
      finally{try{await c.query('rollback');}catch{}}
    }
  }
}
console.log(JSON.stringify(out));
await c.end();
