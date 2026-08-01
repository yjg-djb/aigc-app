import { apiRequest } from "../../services/httpClient";
import type { AfterSaleRequest,AfterSaleRole,SettlementReport } from "./types";
function prefix(role:AfterSaleRole):string{return role==="consumer"?"/api/after-sales":role==="merchant"?"/api/merchant/after-sales":"/api/admin/after-sales";}
export async function listAfterSales(role:AfterSaleRole="consumer",orderId?:string):Promise<AfterSaleRequest[]>{const query=orderId?`?orderId=${encodeURIComponent(orderId)}`:"";return(await apiRequest<{items:AfterSaleRequest[]}>(`${prefix(role)}${query}`)).items;}
export function createAfterSale(input:Readonly<Record<string,unknown>>):Promise<AfterSaleRequest>{return apiRequest("/api/after-sales",{method:"POST",body:JSON.stringify({...input,idempotencyKey:crypto.randomUUID()})});}
export function actAfterSale(role:AfterSaleRole,id:string,input:Readonly<Record<string,unknown>>):Promise<AfterSaleRequest>{return apiRequest(`${prefix(role)}/${encodeURIComponent(id)}/actions`,{method:"POST",body:JSON.stringify({...input,idempotencyKey:crypto.randomUUID()})});}
export function getMerchantSettlements():Promise<SettlementReport>{return apiRequest("/api/merchant/settlements");}
