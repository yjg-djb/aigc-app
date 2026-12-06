// @vitest-environment node
import {createServer,type IncomingMessage,type ServerResponse} from "node:http";
import type {AddressInfo} from "node:net";
import {afterEach,expect,it,vi} from "vitest";
import {createIsolatedServiceIngress} from "../../server/api/isolated-service-ingress.ts";
import {sendError} from "../../server/api/http.mjs";

const servers:ReturnType<typeof createServer>[]=[];
afterEach(async()=>{await Promise.all(servers.splice(0).map(server=>new Promise<void>(resolve=>server.close(()=>resolve()))));});
async function start(dispatch:(req:IncomingMessage,res:ServerResponse)=>Promise<void>) {
  const server=createServer((req,res)=>{void dispatch(req,res).catch(error=>sendError(res,error));});
  servers.push(server);
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));return "http://127.0.0.1:"+(server.address() as AddressInfo).port;
}
it.each(["ordinary","companion"])("preserves webhook bytes and refusal before %s legacy dispatch",async entry=>{
  const bytes=Buffer.from("a=+%2B%2f&key=one&key=two&utf=%E6%94%AF","ascii");
  let reads=0;
  const payment={dispatch:vi.fn(async({req,res}:{req:IncomingMessage;res:ServerResponse})=>{
    expect(req.readableEnded).toBe(false);const chunks=[];for await(const part of req)chunks.push(part);reads++;
    expect(Buffer.concat(chunks)).toEqual(bytes);res.writeHead(200,{"content-type":"text/plain"}).end("success");return true;
  })};
  const ordinary=vi.fn(async(_req:IncomingMessage,res:ServerResponse)=>{res.writeHead(403).end(entry);});
  const ingress=createIsolatedServiceIngress({environment:{},payment,ordinaryRateIdentity:async()=>null,verifyToken:async()=>{throw Error("no bearer");}});
  const base=await start(ingress.before(ordinary)),path="/api/payments/provider-events/alipay";
  const response=await fetch(base+path,{method:"POST",body:bytes});expect(response.status).toBe(200);expect(await response.text()).toBe("success");
  expect(reads).toBe(1);expect(ordinary).not.toHaveBeenCalled();
  payment.dispatch.mockResolvedValueOnce(false);
  expect((await fetch(base+path,{method:"POST",body:bytes})).status).toBe(503);expect(ordinary).not.toHaveBeenCalled();
  payment.dispatch.mockRejectedValueOnce(Object.assign(Error("Payment verification rejected"),{statusCode:401}));
  expect((await fetch(base+path,{method:"POST",body:bytes})).status).toBe(401);expect(ordinary).not.toHaveBeenCalled();
  for(const path of ["/api/admin/settlement-batches","/api/merchant/store"]){
    const denied=await fetch(base+path,{method:"POST",body:"{}"});expect(denied.status).toBe(403);expect(await denied.text()).toBe(entry);
  }
  expect(ordinary).toHaveBeenCalledTimes(2);expect(payment.dispatch).toHaveBeenCalledTimes(3);
});

