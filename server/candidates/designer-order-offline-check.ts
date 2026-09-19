import { diagnoseDesignerOrderResourceConfiguration,loadDesignerOrderRuntimeConfiguration } from "./designer-order-configuration.ts";

/** Offline only. Passing this report never grants runtime or release admission. */
export function inspectDesignerOrderOfflineConfiguration(environment:Readonly<Record<string,string|undefined>>) {
  let status:"disabled"|"blocked"|"configuration_valid"="blocked";
  let configurationChecked=false;
  const issues:{readonly component:string;readonly code:string}[]=[];
  try{
    if(!loadDesignerOrderRuntimeConfiguration(environment))status="disabled";
    else{
      configurationChecked=true;
      const result=diagnoseDesignerOrderResourceConfiguration(environment);
      issues.push(...result.issues);if(result.valid)status="configuration_valid";
    }
  }catch{issues.push({component:"activation",code:"CONFIGURATION_INVALID"});}
  return Object.freeze({scope:"designer_order_offline_configuration" as const,status,configurationChecked,releaseReady:false as const,
    networkRequests:0 as const,listenersStarted:false as const,workersStarted:false as const,
    issues:Object.freeze(issues.map(issue=>Object.freeze(issue))),
    externalChecks:Object.freeze(["database_schema_0138","consumer_issuer_audience_trust","jwks_publishing_authority","private_storage_policy","private_object_read"].map(component=>Object.freeze({component,status:"not_checked" as const}))),
  });
}
