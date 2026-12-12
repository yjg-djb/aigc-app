// From the repository root, use a disposable PG16 verification cluster only.
// Set PG16_VERIFY_DB to an upgraded 20261210 template, plus PG16_PORT,
// PG16_ADMIN_PASSWORD and PG16_ROLE_PASSWORD. This test commits in a fresh clone.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createManagementBookHandler } from "../../server/candidates/management-book-reader.ts";
import { createManagementIdentityProvider } from "../../server/engines/management-identity.ts";
import { agentAppResourceFixture } from "../../tests/fixtures/agent-app-resources.ts";
import { initializeRequestContext, send, sendError } from "../../server/api/http.mjs";

const { PG16_VERIFY_DB: template, PG16_PORT: port, PG16_ADMIN_PASSWORD: adminPass, PG16_ROLE_PASSWORD: rolePass } = process.env;
assert.match(template, /^ido_verify_[a-z0-9_]{1,38}$/);
assert.match(port, /^[0-9]{4,5}$/);
assert.ok(rolePass && adminPass);
const name = "ido_verify_onboard_" + randomUUID().replaceAll("-", "");
const url = (role, pass, db) => "postgresql://" + role + ":" + encodeURIComponent(pass) + "@127.0.0.1:" + port + "/" + db;
const root = createPostgresDatabase({ connectionString: url("postgres", adminPass, "postgres") });
const opsUrl = url("ido_management_operations", rolePass, name);
const read = file => readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const connections = [], fixtures = [], providers = {}, actors = {}, errors = [];
let created = false, web;
try {
  await root.query("CREATE DATABASE " + name + " TEMPLATE " + template);
  created = true;
  const admin = createPostgresDatabase({ connectionString: url("postgres", adminPass, name) });
  const ops = createPostgresDatabase({ connectionString: opsUrl });
  connections.push(admin, ops);
  await admin.query(read("upgrade.sql"));
  const shop = randomUUID(), license = randomUUID();
  for (const domain of ["platform", "store"]) {
    const issuer = "https://" + domain + ".local.invalid", subject = randomUUID();
    const f = agentAppResourceFixture(opsUrl, issuer);
    fixtures.push(f);
    const provider = createManagementIdentityProvider({
      [domain.toUpperCase() + "_OIDC_ISSUER_URL"]: issuer,
      [domain.toUpperCase() + "_OIDC_AUDIENCE"]: domain,
      [domain.toUpperCase() + "_OIDC_CLIENT_ID"]: domain + "-client",
      [domain.toUpperCase() + "_OIDC_JWKS_URL"]: f.environment.OIDC_JWKS_URL,
    }, domain, f.transports.identity);
    const token = f.token(subject, { aud: domain, azp: domain + "-client", acr: domain === "platform" ? "2" : "1", auth_time: Math.floor(Date.now()/1000) });
    const p = await provider.authenticate("Bearer " + token);
    providers[domain] = provider;
    actors[domain] = token;
    await admin.query("insert into profiles(id,account_status,account_domain,identity_subject,identity_issuer,display_name) values ($1,'active',$2,$3,$4,'Local test')", [p.accountId, domain, subject, issuer]);
    if (domain === "store") {
      await admin.query("insert into stores(id,owner_id,name,slug,store_type,status,application) values ($1,$2,'Test Shop',$3,'merchant','draft',jsonb_build_object('license_file_id',$4::text))", [shop,p.accountId,"test-"+shop,license]);
      await admin.query("insert into trust_private_files(id,owner_id,store_id,purpose,file_name,content_type,byte_length,sha256,bytes,source_event_key) values ($1,$2,$3,'business_license','test.png','image/png',20,encode(sha256(repeat('a',20)::bytea),'hex'),repeat('a',20)::bytea,$4)", [license,p.accountId,shop,"test:"+license]);
    }
    await admin.query("insert into management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id) values ($1,$2,$3,$4,'Local test',$5)",[p.accountId,domain,subject,issuer,domain==="store"?shop:null]);
    if (domain === "platform") await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'local test')",[p.accountId]);
  }
  const handle = createManagementBookHandler(ops, providers, ops);
  web = createServer((req,res) => {
    initializeRequestContext(req,res);
    handle(req,res,new URL(req.url,"http://127.0.0.1")).then(ok => { if (!ok) send(res,404,{}); })
      .catch(err => { errors.push([err.code,err.message]); sendError(res,err); });
  });
  await new Promise((resolve,reject) => web.once("error",reject).listen(0,"127.0.0.1",resolve));
  async function call(path, method="GET", data, key, expected=200) {
    const domain = path.startsWith("/api/admin/") ? "platform" : "store";
    const r = await fetch("http://127.0.0.1:"+web.address().port+path, { method, headers: {
      authorization: "Bearer "+actors[domain], "x-ido-identity-scope":domain,
      ...(data ? {"content-type":"application/json","idempotency-key":key} : {}),
    }, body:data ? JSON.stringify(data) : undefined });
    const out = await r.json();
    assert.equal(r.status,expected,method+" "+path+" "+r.status+" "+JSON.stringify(errors.at(-1)));
    return out;
  }
  const entry="/api/merchant/onboarding", detail="/api/admin/store-applications/"+shop;
  const draft=await call(entry);
  assert.equal(draft.store.application.license_file_id,license);
  const form={name:"Test Shop",store_type:"merchant",description:"Local review",entity_type:"company",entity_name:"Test Company",contact_name:"Contact",contact_phone:"13800138000",product_categories:["礼物定制"],license_file_id:license,accept_agreement:true,expected_revision:draft.revision};
  const key=randomUUID();
  await call(entry,"POST",form,key,500);
  assert.deepEqual(errors.at(-1),["42703","column e.actor_id does not exist"]);
  assert.equal((await call(entry)).store.status,"draft");
  console.log("Reproduced 42703 at commit. Draft unchanged.");
  for (let i=0;i<2;i++) {
    await admin.query(read("upgrade.sql"));
    await admin.query(read("commit-audit.sql"));
  }
  for (let i=0;i<2;i++) assert.equal((await call(entry,"POST",form,key)).store.status,"pending");
  await call(entry,"POST",form,randomUUID(),409);
  assert.equal((await call(entry)).authorized,false);
  const approve = async (revision, id, expected) => call(detail,"PATCH",{decision:"approve",reason:"本地隔离审核",expected_revision:revision,idempotency_key:id},id,expected);
  const pending=await call(detail);
  assert.equal(pending.status,"pending");
  await assert.rejects(
    admin.query("update public.stores set status='rejected',rejection_reason='Missing audit' where id=$1", [shop]),
    { message: "STORE_STATUS_GOVERNANCE_EVENT_REQUIRED" },
  );
  assert.equal((await call(detail)).status,"pending");
  await approve(pending.review_revision,randomUUID(),409);
  assert.equal(errors.at(-1)[0],"STORE_QUALIFICATION_REQUIRED");
  const q=randomUUID();
  const docs={qualification_type:"经营资质",qualification_number:"LOCAL-ONLY-12345",qualification_expires_at:new Date(Date.now()+86400000*60).toISOString(),reason:"本地隔离资质测试",idempotency_key:q,expected_revision:pending.review_revision};
  for (let i=0;i<2;i++) await call(detail+"/qualification","PATCH",docs,q);
  const fixed=await call(detail), permanentKey=randomUUID();
  assert.equal(Date.parse(fixed.qualification_expires_at), Date.parse(docs.qualification_expires_at));
  const longTerm={...docs,qualification_type:"营业执照",qualification_expires_at:"9999-12-31T15:59:59.999Z",
    expected_revision:fixed.review_revision,idempotency_key:permanentKey,reason:"本机校验长期有效营业执照"};
  for(let i=0;i<2;i++) await call(detail+"/qualification","PATCH",longTerm,permanentKey);
  const ready=await call(detail), approval=randomUUID();
  assert.equal(Date.parse(ready.qualification_expires_at), Date.parse(longTerm.qualification_expires_at));
  const queue = await call("/api/admin/store-applications?status=pending&limit=50");
  assert.equal(queue.items.find(row => row.id === shop)?.qualification_state, "current");
  for (let i=0;i<2;i++) await approve(ready.review_revision,approval,200);
  assert.equal((await call(entry)).authorized,true);
  assert.equal((await call(detail)).status,"active");
  const active = await call("/api/admin/store-applications?status=active&qualification=current&limit=50");
  assert.ok(active.items.some(row => row.id === shop));
  const expiring = await call("/api/admin/store-applications?status=active&qualification=expiring&limit=50");
  assert.ok(!expiring.items.some(row => row.id === shop));
  const audit=await admin.query("select e.action from store_governance_events e join platform_admin_audit_events a on a.source_event_key='merchant-store-audit:'||e.id where e.store_id=$1 and e.actor_id=a.actor_id order by e.action",[shop]);
  assert.deepEqual(audit.rows.map(row=>row.action),["approve","qualification_update","qualification_update"]);
  console.log("PASS: committed submit/replay, duplicate denied, missing qualification blocked, qualification + approval/replay, active owner, fixed and permanent terms, three paired audits");
} finally {
  if (web?.listening) await new Promise(resolve=>web.close(resolve));
  for (const f of fixtures) await f.close();
  for (const db of connections) await db.close();
  if (created) await root.query("DROP DATABASE "+name);
  await root.close();
}
