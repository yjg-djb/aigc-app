import { inspectDesignerOrderOfflineConfiguration } from "../server/candidates/designer-order-offline-check.ts";

const args=process.argv.slice(2);
if(args.length!==1||args[0]!=="--check-env"){
  console.error("Usage: node scripts/check-designer-order-configuration.mjs --check-env");
  process.exitCode=2;
}else{
  // No dotenv, network clients, credentials output, or resource constructors.
  const report=inspectDesignerOrderOfflineConfiguration(Object.freeze({...process.env}));
  console.log(JSON.stringify(report,null,2));
  if(report.status==="blocked")process.exitCode=1;
}
