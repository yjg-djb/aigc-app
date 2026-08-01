import { apiRequest } from "./httpClient";
import type { ClientRouteGroup } from "./telemetry";
type Name="template_impression"|"creation_started"|"cart_item_added"|"checkout_started";type Source="cart"|"catalog"|"checkout"|"creation"|"discovery"|"product_detail"|"unknown";type Event={name:Name;route_group:ClientRouteGroup;source_group:Source;quantity:number;};
const queue:Event[]=[];let consent=false,timer:number|null=null;
export function setConversionFunnelConsent(value:boolean){consent=Boolean(value);if(!consent){queue.splice(0);if(timer!==null)window.clearTimeout(timer);timer=null;}}
export function recordConversionEvent(event:{name:Name;route_group:ClientRouteGroup;source_group:Source;quantity?:number}){if(!consent)return;queue.push({...event,quantity:event.name==="template_impression"?Math.min(50,Math.max(1,Math.trunc(event.quantity||1))):1});if(queue.length>60)queue.splice(0,queue.length-60);if(queue.length>=20)void flushConversionFunnel();else if(timer===null)timer=window.setTimeout(()=>{timer=null;void flushConversionFunnel();},10_000);}
export async function flushConversionFunnel(){if(!consent||!queue.length)return;const events=queue.splice(0,20);try{await apiRequest("/api/telemetry/funnel",{method:"POST",body:JSON.stringify({schema_version:1,events})});}catch{/* analytics never blocks a product flow */}}
