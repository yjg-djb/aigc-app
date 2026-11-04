/** Explicit operator task for crowdfunding phase 1 (user-approved 2026-11-04). No implicit .env loading, service switch or mobile build. */
import {createPostgresDatabase} from "../server/storage/postgres/database.ts";
import {installCrowdfundingSchema,verifyCrowdfundingSchema} from "../server/storage/postgres/crowdfunding-schema.ts";

const [mode,flag,expected,...extra]=process.argv.slice(2);
if(!["verify","install"].includes(mode)||flag!=="--database"||!expected||extra.length
 ||!/^[a-zA-Z0-9_]{1,63}$/.test(expected)||!process.env.DATABASE_URL){
 console.error("Usage: node scripts/crowdfunding-schema.mjs verify|install --database EXACT_DATABASE_NAME (DATABASE_URL supplied by trusted runtime)");
 process.exitCode=2;
}else{
 const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL,applicationName:"crowdfunding-schema",maxConnections:1});
 try{
  const actual=(await db.query("select current_database() name")).rows[0]?.name;
  if(actual!==expected)throw Object.assign(Error("Database mismatch"),{code:"CROWDFUNDING_DATABASE_MISMATCH"});
  if(mode==="install")await installCrowdfundingSchema(db);
  await verifyCrowdfundingSchema(db);
  console.log(JSON.stringify({status:"crowdfunding-schema-verified",mode,serviceChanged:false,mobileBuilds:0}));
 }catch(error){
  const code=error?.code;
  console.error(JSON.stringify({status:"not-confirmed",code:typeof code==="string"&&/^(CROWDFUNDING_[A-Z_]+|[A-Z0-9]{5})$/.test(code)?code:"CROWDFUNDING_SCHEMA_CHECK_FAILED"}));
  process.exitCode=1;
 }finally{await db.close();}
}
