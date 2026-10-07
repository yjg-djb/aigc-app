/** Operator-only, explicit additive migration. No service switch or implicit environment loading. */
import {createPostgresDatabase} from "../server/storage/postgres/database.ts";
import {creativeMaterialChecksum,installCreativeMaterialSchema,verifyCreativeMaterialSchema} from "../server/storage/postgres/creative-material-migration.ts";

const [mode,flag,expected,...extra]=process.argv.slice(2);
if(!["verify","install"].includes(mode)||flag!=="--database"||!expected||extra.length
  ||!/^[a-zA-Z0-9_]{1,63}$/.test(expected)||!process.env.DATABASE_URL){
  console.error("Usage: node scripts/creative-material-schema.mjs verify|install --database EXACT_DATABASE_NAME (DATABASE_URL supplied by the existing trusted runtime)");
  process.exitCode=2;
}else{
  const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL,applicationName:"creative-material-schema",maxConnections:1});
  try{
    const actual=(await db.query("select current_database() name")).rows[0]?.name;
    if(actual!==expected)throw Object.assign(Error("database mismatch"),{code:"MATERIAL_DATABASE_MISMATCH"});
    if(mode==="install")await installCreativeMaterialSchema(db);
    await verifyCreativeMaterialSchema(db);
    console.log(JSON.stringify({status:"materials-schema-verified",mode,checksum:creativeMaterialChecksum,serviceChanged:false}));
  }catch(cause){
    const code=cause?.code;
    console.error(JSON.stringify({status:"not-confirmed",code:typeof code==="string"&&/^(MATERIAL_[A-Z_]+|[A-Z0-9]{5})$/.test(code)?code:"MATERIAL_SCHEMA_CHECK_FAILED"}));
    process.exitCode=1;
  }finally{await db.close();}
}
