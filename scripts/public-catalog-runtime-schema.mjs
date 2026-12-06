import {createPostgresDatabase} from "../server/storage/postgres/database.ts";
import {installPublicCatalogRuntime} from "../server/storage/postgres/public-catalog-runtime-schema.ts";

const [action,dbFlag,name,roleFlag,role,...rest]=process.argv.slice(2);
if(!["install","rollback"].includes(action)||dbFlag!=="--database"||roleFlag!=="--web-role"||!name||!role||rest.length||!process.env.DATABASE_URL){
  console.error("Usage: public-catalog-runtime-schema.mjs install|rollback --database EXACT_NAME --web-role WEB_ROLE");process.exitCode=2;
}else{
  const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL,applicationName:"catalog-runtime-maintenance",maxConnections:1});
  try{await installPublicCatalogRuntime(db,name,role,action==="rollback");console.log(JSON.stringify({status:"ok",action,database:name}));}
  catch{console.error("CATALOG_RUNTIME_MAINTENANCE_FAILED");process.exitCode=1;}
  finally{await db.close();}
}

