import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp,rm,symlink,unlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {execFileSync} from "node:child_process";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresContentRepository} from "../../server/storage/postgres/content-community-repository.ts";
import {createContentRecommendationRepository} from "../../server/storage/postgres/content-recommendation-repository.ts";
import {contentFingerprint} from "../../server/context/content-community.ts";

const source="5b8f22741c25ff07b4ed0a75aa5667d47695ba01";

export async function verifyPriorVersionWithNewData({admin,adminUrl,webUrl,undo,disableLogins}){
  for(const value of [adminUrl,webUrl]){
    const url=new URL(value);
    assert.equal(url.hostname,"127.0.0.1");assert.equal(url.pathname,"/synthetic_release_roles");
  }
  const web=createPostgresDatabase({connectionString:webUrl,maxConnections:2});
  const previous=process.env.WEB_CONSUMER_IDENTITY_SYNC;
  const issuer="https://synthetic.invalid/realms/original",buyer=randomUUID(),author=randomUUID(),work=randomUUID(),key=randomUUID();
  const draft={title:"Synthetic retained draft",product_id:null,payload:{story:"Keep the content after rollback"}};
  let draftId;
  try {
    process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
    const repo=createPostgresContentRepository(web);
    for(const id of [buyer,author]){
      await repo.ensurePrincipal({accountId:id,subject:id,issuer,email:null,displayName:"Fixture",avatarUrl:null,role:"consumer",
        assuranceLevel:"aal1",authenticationMethods:[]});
    }
    await admin.query("insert into public.creation_projects(id,user_id,title,public_title,public_body,content_kind,publication_status,moderation_status,visibility,published_at) values($1,$2,'Public fixture','Public fixture','Public body','product','published','active','public',now())",[work,author]);
    draftId=(await repo.saveCreation(buyer,draft,key,contentFingerprint(draft))).item.id;
    assert.ok((await createContentRecommendationRepository(web).list(buyer,null,20)).items.some(row=>row.id===work));
  } finally {
    await web.close();
    if(previous===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=previous;
  }
  const snapshot=async()=> (await admin.query("select (select to_jsonb(p) from public.creation_projects p where p.id=$1) draft,"+
    "(select jsonb_agg(to_jsonb(r) order by source_event_key) from content_mutation_receipts.receipts r where creation_id=$1) receipts,"+
    "(select jsonb_agg(to_jsonb(s) order by id) from public.content_recommendation_sessions s where viewer_id=$2) recommendations",[draftId,buyer])).rows[0];
  const before=await snapshot();
  assert.ok(before.receipts?.length && before.recommendations?.length);
  await undo();
  await disableLogins();
  assert.deepEqual(await snapshot(),before);

  const directory=await mkdtemp(join(tmpdir(),"ido-prior-release-"));
  let linked=false;
  try {
    const archive=join(directory,"prior.tar");
    execFileSync("git",["archive","--format=tar","--output",archive,source,"server","shared","package.json"],{stdio:"pipe"});
    execFileSync("tar",["-xf",archive,"-C",directory],{stdio:"pipe"});
    await symlink(resolve("node_modules"),join(directory,"node_modules"),process.platform==="win32"?"junction":"dir");linked=true;
    const script=[
      "import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';",
      "import {createPostgresDatabase} from './server/storage/postgres/database.ts';",
      "import {createPostgresContentRepository} from './server/storage/postgres/content-community-repository.ts';",
      "import {verifyContentMutationReceiptSchema} from './server/storage/postgres/content-mutation-receipt-schema.ts';",
      "import {verifyContentRecommendationSchema} from './server/storage/postgres/content-recommendation-schema.ts';",
      "import {createContentRecommendationRepository} from './server/storage/postgres/content-recommendation-repository.ts';",
      "import {contentFingerprint} from './server/context/content-community.ts';",
      "const {buyer,author,work,key,draft,draftId}=JSON.parse(process.env.CASE_DATA);",
      "const db=createPostgresDatabase({connectionString:process.env.LEGACY_LOCAL_DSN});",
      "try{const repo=createPostgresContentRepository(db);await db.run(tx=>verifyContentMutationReceiptSchema(tx));",
      "await verifyContentRecommendationSchema(db);",
      "assert.ok((await createContentRecommendationRepository(db).list(buyer,null,20)).items.some(row=>row.id===work));",
      "const original=await repo.saveCreation(buyer,draft,key,contentFingerprint(draft));",
      "assert.equal(original.replayed,true);assert.equal(original.item.id,draftId);",
      "assert.ok(!(await repo.listCreations(author,null,20)).items.some(r=>r.id===draftId));",
      "assert.equal((await repo.saveCreation(buyer,draft,randomUUID(),contentFingerprint(draft))).replayed,false);",
      "}finally{await db.close();}"
    ].join("\n");
    execFileSync(process.execPath,["--input-type=module","--eval",script],{cwd:directory,stdio:"pipe",timeout:45000,
      env:{...process.env,LEGACY_LOCAL_DSN:adminUrl,CASE_DATA:JSON.stringify({buyer,author,work,key,draft,draftId})}});
  } finally {
    if(linked)await unlink(join(directory,"node_modules"));
    await rm(directory,{recursive:true,force:true});
  }
  return source;
}
