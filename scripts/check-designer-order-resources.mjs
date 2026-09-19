import { inspectDesignerOrderResources } from "../server/candidates/designer-order-resource-check.ts";

const args=process.argv.slice(2);
if(args.length!==1||args[0]!=="--probe-resources"){
  console.error("Usage: node scripts/check-designer-order-resources.mjs --probe-resources");
  process.exitCode=2;
}else{
  try{
    const report=await inspectDesignerOrderResources({environment:process.env});
    console.log(JSON.stringify(report,null,2));
    if(report.status==="blocked")process.exitCode=1;
  }catch{
    console.error("DESIGNER_ORDER_RESOURCE_CHECK_FAILED");process.exitCode=1;
  }
}
