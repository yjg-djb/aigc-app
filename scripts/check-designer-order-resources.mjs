import { inspectDesignerOrderResources } from "../server/candidates/designer-order-resource-check.ts";

const args=process.argv.slice(2);
if(![1,2].includes(args.length)||new Set(args).size!==args.length||!args.includes("--probe-resources")||args.some(arg=>!["--probe-resources","--purchase-capabilities"].includes(arg))){
  console.error("Usage: node scripts/check-designer-order-resources.mjs --probe-resources [--purchase-capabilities]");
  process.exitCode=2;
}else{
  try{
    const report=await inspectDesignerOrderResources({environment:process.env,purchaseCapabilities:args.includes("--purchase-capabilities")});
    console.log(JSON.stringify(report,null,2));
    if(report.status==="blocked")process.exitCode=1;
  }catch{
    console.error("DESIGNER_ORDER_RESOURCE_CHECK_FAILED");process.exitCode=1;
  }
}
