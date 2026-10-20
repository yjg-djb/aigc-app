/** Explicit operator task for approved UI item C. No implicit .env loading, service switch or mobile build. */
import {createPostgresDatabase} from "../server/storage/postgres/database.ts";
import {installViewingHistorySchema,pruneViewingHistory,verifyViewingHistorySchema} from "../server/storage/postgres/viewing-history-schema.ts";

const [mode,flag,expected,...extra]=process.argv.slice(2);
if(!["verify","install","prune"].includes(mode)||flag!=="--database"||!expected||extra.length
 ||!/^[a-zA-Z0-9_]{1,63}$/.test(expected)||!process.env.DATABASE_URL){
 console.error("Usage: node scripts/viewing-history-schema.mjs verify|install|prune --database EXACT_DATABASE_NAME (DATABASE_URL supplied by trusted runtime)");
 process.exitCode=2;
}else{
 const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL,applicationName:"viewing-history-schema",maxConnections:1});
 try{
  const actual=(await db.query("select current_database() name")).rows[0]?.name;
  if(actual!==expected)throw Object.assign(Error("Database mismatch"),{code:"VIEWING_HISTORY_DATABASE_MISMATCH"});
  if(mode==="install")await installViewingHistorySchema(db);
  await verifyViewingHistorySchema(db);
  const pruned=mode==="prune"?await pruneViewingHistory(db):0;
  console.log(JSON.stringify({status:"viewing-history-schema-verified",mode,pruned,serviceChanged:false,mobileBuilds:0}));
 }catch(error){
  const code=error?.code;
  console.error(JSON.stringify({status:"not-confirmed",code:typeof code==="string"&&/^(VIEWING_HISTORY_[A-Z_]+|[A-Z0-9]{5})$/.test(code)?code:"VIEWING_HISTORY_SCHEMA_CHECK_FAILED"}));
  process.exitCode=1;
 }finally{await db.close();}
}
