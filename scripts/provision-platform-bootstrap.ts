import { randomUUID } from "node:crypto";
import { managementAccountId } from "../server/context/management-account.ts";
import { createManagementIdentityProvider } from "../server/engines/management-identity.ts";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";

// Explicit operator command, never imported by a login handler. Credentials stay in the identity service.
const issuer=process.env.PLATFORM_OIDC_ISSUER_URL?.trim().replace(/\/+$/u,""),subject=process.env.BOOTSTRAP_PLATFORM_SUBJECT?.trim(),name=process.env.BOOTSTRAP_PLATFORM_NAME?.trim();
if(!issuer||!subject||subject.length>255||!name||name.length>40||!createManagementIdentityProvider(process.env,"platform"))throw new Error("请配置独立平台身份服务以及 BOOTSTRAP_PLATFORM_SUBJECT / BOOTSTRAP_PLATFORM_NAME");
const id=managementAccountId("platform",issuer,subject);
if(!process.argv.includes("--apply")) {
  console.log(JSON.stringify({mode:"review_only",account_domain:"platform",account_id:id,issuer,subject,display_name:name,role:"super_admin",note:"未修改数据库。--apply 仅用于已审核的首个独立平台账号。"},null,2));
} else {
  if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL 未配置");
  const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL});
  try{await db.run(async tx=>{
    await tx.query("select pg_advisory_xact_lock(hashtextextended('management-platform-bootstrap',0))");
    if((await tx.query("select 1 from management_accounts a join platform_admin_role_assignments r on r.user_id=a.id where a.account_domain='platform' and r.role='super_admin' and r.status='active'")).rows.length)throw new Error("已有独立平台超级管理员，请通过正式交接流程处理");
    await tx.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,$4)",[id,issuer,subject,name]);
    await tx.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,$4)",[id,issuer,subject,name]);
    await tx.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Explicit operator bootstrap of separate platform directory')",[id]);
    await tx.query("insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state) values($1,'platform.roles.manage','management_account.bootstrap','management_account',$2,$3,'Explicit operator bootstrap',$4::jsonb)",[id,id,`management-bootstrap:${randomUUID()}`,JSON.stringify({id,account_domain:"platform",issuer,subject})]);
  });console.log(JSON.stringify({created:true,account_domain:"platform",account_id:id}));}finally{await db.close();}
}
