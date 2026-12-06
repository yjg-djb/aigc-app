import {readFile} from "node:fs/promises";
import {parseArgs} from "node:util";
import {OPEN_AFTER_SALE_STATUSES, resolveOrderAutoReceiptDays} from "../server/context/commerce.ts";
import {createPostgresDatabase} from "../server/storage/postgres/database.ts";
import {notificationOutboxDispatchSql} from "../server/storage/postgres/notification-outbox-dispatcher.ts";

const schema = "ido_order_maintenance";
const routines = ["health()", "stopped(text)", "maintain(text)", "confirm_due(integer)", "remind(integer)", "leader(integer)",
  "dispatch_transactional(integer,text)", "dispatch_content(integer,text)"];
const {positionals, values} = parseArgs({allowPositionals:true, options:Object.fromEntries(
  ["database","web-role","maintenance-role","receipt-days","stale-hours"].map(name=>[name,{type:"string"}]))});
const [action] = positionals;
const web = values["web-role"], worker = values["maintenance-role"];
let database;
try {
  if (positionals.length!==1 || !["install","rollback"].includes(action) || !/^[A-Za-z0-9_]{1,63}$/u.test(values.database??"") ||
    ![web,worker].every(role=>role && /^[a-z_][a-z0-9_]{0,62}$/u.test(role) && !/^(postgres|public|admin|pg_.*)$/u.test(role)) ||
    web===worker || !process.env.DATABASE_URL) throw Error("INVALID_BINDING");
  const days = resolveOrderAutoReceiptDays(values["receipt-days"]);
  const stale = Number(values["stale-hours"]??72);
  if(!Number.isInteger(stale) || stale<0 || stale>8760) throw Error("INVALID_NOTIFICATION_AGE");
  database = createPostgresDatabase({connectionString:process.env.DATABASE_URL, maxConnections:1, applicationName:"order-maintenance-installer"});
  const sql = await readFile(new URL("../ops/consumer-web-runtime-20261206/order-maintenance-functions.sql",import.meta.url),"utf8");
  await database.run(async tx=>{
    await tx.query("SET LOCAL search_path=pg_catalog,pg_temp");
    await tx.query("SET LOCAL lock_timeout='8s'");
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('ido_order_maintenance_install',0))");
    const target = (await tx.query(`SELECT current_database() AS db, session_user=current_user AS direct,
      ARRAY(SELECT oid::text FROM pg_roles r WHERE rolname=ANY($1) AND rolcanlogin AND NOT
        (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
        AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid)
        AND NOT has_schema_privilege(r.oid,'public','CREATE') AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
        ORDER BY array_position($1::name[],r.rolname)) AS roles,
      NOT EXISTS(SELECT FROM pg_namespace n,aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
        WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND acl.grantee<>n.nspowner
          AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND r.rolsuper)) AS trusted_public`,[[web,worker]])).rows[0];
    if(target.db!==values.database || !target.direct || !target.trusted_public || target.roles.length!==2) throw Error("TARGET_MISMATCH");
    const raw = (await tx.query(`SELECT EXISTS(SELECT FROM pg_class c CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p
      WHERE c.oid=ANY(ARRAY['public.orders'::regclass,'public.order_fulfillments'::regclass,'public.commerce_outbox'::regclass,
      'public.notifications'::regclass,'public.after_sale_requests'::regclass,'public.notification_preferences'::regclass]) AND
      (has_any_column_privilege($1::name,c.oid,p) OR has_table_privilege($1::name,c.oid,'DELETE,TRUNCATE,TRIGGER')) ) AS unsafe`,[worker])).rows[0];
    if(raw.unsafe) throw Error("WORKER_HAS_DIRECT_TABLE_ACCESS");
    const marker = "ido-order-maintenance-v1:"+target.roles.join(":");
    const existing = (await tx.query("SELECT nspowner=current_user::regrole AS owned, obj_description(oid,'pg_namespace') AS marker FROM pg_namespace WHERE nspname=$1",[schema])).rows[0];
    if(existing && (!existing.owned || existing.marker!==marker)) throw Error("SCHEMA_BINDING_MISMATCH");
    if(existing){
      const bound=(await tx.query("SELECT web_role,worker_role,receipt_days,stale_hours FROM ido_order_maintenance.settings WHERE singleton")).rows[0];
      if(bound?.web_role!==web || bound?.worker_role!==worker || bound.receipt_days!==days || bound.stale_hours!==stale) throw Error("POLICY_MISMATCH");
    }
    if(action==="rollback"){
      if(!existing) return;
      const available=(await tx.query("SELECT pg_try_advisory_xact_lock(6296,14903) AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND usename=$1) AS clear",[worker])).rows[0];
      if(!available.clear) throw Error("MAINTENANCE_WORKER_STILL_ACTIVE");
      for(const routine of routines) await tx.query("DROP FUNCTION "+schema+"."+routine+" RESTRICT");
      await tx.query("DROP TABLE ido_order_maintenance.state, ido_order_maintenance.settings RESTRICT");
      await tx.query("DROP SCHEMA ido_order_maintenance RESTRICT");
      return;
    }
    if(!existing) {
      await tx.query("CREATE SCHEMA ido_order_maintenance");
      await tx.query("COMMENT ON SCHEMA ido_order_maintenance IS '"+marker+"'");
    }
    await tx.query("REVOKE ALL ON SCHEMA ido_order_maintenance FROM PUBLIC");
    for(const kind of ["transactional","content"]){
      await tx.query("CREATE OR REPLACE FUNCTION "+schema+".dispatch_"+kind+"(integer,text) RETURNS TABLE(claimed integer,delivered integer,deduplicated integer,suppressed integer,dead_lettered integer) LANGUAGE sql SET search_path=pg_catalog,public,pg_temp AS $dispatch$"+notificationOutboxDispatchSql(kind)+"$dispatch$");
    }
    if(!OPEN_AFTER_SALE_STATUSES.every(status=>/^[a-z_]+$/u.test(status))) throw Error("INVALID_AFTER_SALE_STATE");
    await tx.query(sql.replaceAll("__OPEN_CASES__",OPEN_AFTER_SALE_STATUSES.map(status=>"'"+status+"'").join(",")));
    await tx.query("INSERT INTO ido_order_maintenance.settings VALUES(true,$1,$2,$3,$4) ON CONFLICT(singleton) DO NOTHING",[web,worker,days,stale]);
    await tx.query("REVOKE ALL ON ALL TABLES IN SCHEMA ido_order_maintenance FROM PUBLIC");
    await tx.query("REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_order_maintenance FROM PUBLIC");
    await tx.query("GRANT USAGE ON SCHEMA ido_order_maintenance TO "+web+","+worker);
    await tx.query("GRANT EXECUTE ON FUNCTION ido_order_maintenance.health() TO "+web);
    await tx.query("GRANT EXECUTE ON FUNCTION ido_order_maintenance.maintain(text),ido_order_maintenance.stopped(text) TO "+worker);
  });
  console.log(JSON.stringify({status:"verified",action,database:values.database}));
} catch(error) {
  const safe=error.code??(/^[A-Z_]+$/u.test(error.message)?error.message:"ORDER_MAINTENANCE_SCHEMA_FAILED");
  console.error(JSON.stringify({status:"not-confirmed",code:safe}));
  process.exitCode=1;
} finally {
  await database?.close();
}
