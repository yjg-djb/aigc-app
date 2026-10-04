import { inspectDesignerOrderOfflineConfiguration } from "./designer-order-offline-check.ts";
import { designerPurchaseSchemaNotChecked } from "./designer-purchase-schema-check.ts";
import type { DesignerOrderResourceOptions } from "./designer-order-resources.ts";

/** Explicitly invoked read-only resource probe. Never mounts routes or submits orders. */
export async function inspectDesignerOrderResources(options:{readonly environment:Readonly<Record<string,string|undefined>>;readonly transports?:DesignerOrderResourceOptions["transports"];readonly purchaseCapabilities?:boolean}) {
  const environment=Object.freeze({...options.environment}),transports=Object.freeze({...options.transports});
  const purchaseRequested=options.purchaseCapabilities===true;
  let purchaseCapabilities=designerPurchaseSchemaNotChecked();
  const offline=inspectDesignerOrderOfflineConfiguration(environment);
  let status:"disabled"|"blocked"|"resource_checks_passed"=offline.status==="disabled"?"disabled":"blocked";
  let probeAttempted=false,admissionPassed=false;
  let cleanup:"not_opened"|"runtime_owned"|"closed"|"failed"="not_opened";
  const issues=[...offline.issues];
  if(offline.status==="configuration_valid") {
    probeAttempted=true;
    // A failed open is cleaned by the existing factory/runtime contracts. We
    // cannot independently certify its cleanup when no handle was returned.
    cleanup="runtime_owned";
    try {
      const {createDesignerOrderRuntimeFromEnvironment}=await import("./designer-order-resources.ts");
      const runtime=await createDesignerOrderRuntimeFromEnvironment({environment,transports});
      if(!runtime)throw Error("RESOURCE_CHECK_UNAVAILABLE");
      try {
        const result=await runtime.readiness();
        admissionPassed=result.ready;
        if(!result.ready)issues.push({component:"resource_admission",code:"RESOURCE_CHECK_FAILED"});
        if(result.ready&&purchaseRequested){
          try{purchaseCapabilities=await runtime.inspectPurchaseSchema();}
          catch{issues.push({component:"purchase_schema",code:"PURCHASE_SCHEMA_CHECK_FAILED"});}
          if(!purchaseCapabilities.ready&&!issues.some(issue=>issue.component==="purchase_schema"))
            issues.push({component:"purchase_schema",code:"PURCHASE_SCHEMA_NOT_CONFIRMED"});
        }
      }finally{
        try{await runtime.close();cleanup="closed";}
        catch{cleanup="failed";issues.push({component:"resource_cleanup",code:"RESOURCE_CLOSE_FAILED"});}
      }
      if(admissionPassed&&cleanup==="closed"&&(!purchaseRequested||purchaseCapabilities.ready))status="resource_checks_passed";
    }catch{issues.push({component:"resource_admission",code:"RESOURCE_CHECK_FAILED"});}
  }
  return Object.freeze({scope:"designer_order_readonly_resource_check" as const,status,configurationChecked:offline.configurationChecked,
    probeAttempted,cleanup,releaseReady:false as const,listenersStarted:false as const,workersStarted:false as const,
    ...(purchaseRequested?{purchaseCapabilities}:{}),
    issues:Object.freeze(issues.map(issue=>Object.freeze(issue))),
    checks:Object.freeze([
      ...["database_schema_0138","jwks_usable_key","private_storage_policy"].map(component=>Object.freeze({component,status:admissionPassed?"passed" as const:probeAttempted?"not_confirmed" as const:"not_checked" as const})),
      ...["consumer_issuer_audience_trust","jwks_publishing_authority","real_user_token","private_object_read"].map(component=>Object.freeze({component,status:"not_checked" as const})),
    ]),
  });
}
