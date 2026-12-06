/** Explicit operator task. No implicit .env loading, service switch or mobile build. */
import {createPostgresDatabase} from "../server/storage/postgres/database.ts";
import {installContentRecommendationSchema,verifyContentRecommendationSchema,pruneContentRecommendations} from "../server/storage/postgres/content-recommendation-schema.ts";

const [mode,flag,expected,...extra]=process.argv.slice(2);
if(!["verify","install","prune"].includes(mode)||flag!=="--database"||!expected
 ||(extra.length>0 && !(mode==="install" && extra.length===2 && extra[0]==="--grant-role" && /^[a-z_][a-z0-9_]{0,62}$/u.test(extra[1])))
 ||!/^[a-zA-Z0-9_]{1,63}$/.test(expected)||!process.env.DATABASE_URL){
 console.error("Usage: node scripts/content-recommendation-schema.mjs verify|install|prune --database EXACT_DATABASE_NAME [--grant-role APP_ROLE (install only)] (DATABASE_URL supplied by trusted runtime)");
 process.exitCode=2;
}else{
 const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL,applicationName:"content-recommendation-schema",maxConnections:1});
 try{
  const actual=(await db.query("select current_database() name")).rows[0]?.name;
  if(actual!==expected)throw Object.assign(Error("Database mismatch"),{code:"CONTENT_RECOMMENDATION_DATABASE_MISMATCH"});
  if(mode==="install")await installContentRecommendationSchema(db,{grantRole:extra[1]});
  await verifyContentRecommendationSchema(db);
  const pruned=mode==="prune"?await pruneContentRecommendations(db):0;
  console.log(JSON.stringify({status:"recommendation-schema-verified",mode,pruned,serviceChanged:false,mobileBuilds:0}));
 }catch(error){
  const code=error?.code;
  console.error(JSON.stringify({status:"not-confirmed",code:typeof code==="string"&&/^(CONTENT_RECOMMENDATION_[A-Z_]+|[A-Z0-9]{5})$/.test(code)?code:"CONTENT_RECOMMENDATION_SCHEMA_CHECK_FAILED"}));
  process.exitCode=1;
 }finally{await db.close();}
}
