import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { resolve } from "node:path";

/** Pipe only: exercises the actual Python ASGI routes without opening an HTTP listener. */
export async function displayPythonTransport(python:string){
 const child=spawn(python,["-B",resolve("tests/fixtures/display-agent-asgi-bridge.py")],{windowsHide:true,
  env:{SYSTEMROOT:process.env.SYSTEMROOT??"C:\\Windows",PYTHONIOENCODING:"utf-8"},stdio:["pipe","pipe","pipe"]});
 const lines=createInterface({input:child.stdout}),pending:{resolve:(value:Record<string,unknown>)=>void;reject:(error:Error)=>void}[]=[];
 let stderr="";
 child.stderr.on("data",chunk=>{stderr=(stderr+String(chunk)).slice(-6000);});
 lines.on("line",line=>{const waiting=pending.shift();if(waiting){try{waiting.resolve(JSON.parse(line) as Record<string,unknown>);}catch{waiting.reject(Error("Invalid Python bridge output"));}}});
 child.on("error",error=>{for(const item of pending.splice(0))item.reject(error);});
 child.on("exit",()=>{for(const item of pending.splice(0))item.reject(Error(`Python bridge stopped: ${stderr}`));});
 const next=()=>new Promise<Record<string,unknown>>((done,reject)=>{
  const timer=setTimeout(()=>{child.kill();reject(Error("Python bridge timed out"));},30000);
  pending.push({resolve:value=>{clearTimeout(timer);done(value);},reject:error=>{clearTimeout(timer);reject(error);}});
 });
 const ready=await next();if(ready.ready!==true)throw Error("Python bridge is not ready");
 const send=(value:Record<string,unknown>)=>{const result=next();child.stdin.write(JSON.stringify(value)+"\n");return result;};
 const fetcher:typeof fetch=async(address,options)=>{
  const url=new URL(String(address));
  const result=await send({method:options?.method??"GET",path:url.pathname+url.search,headers:Object.fromEntries(new Headers(options?.headers)),body:options?.body??""});
  if(result.failure)throw Error(`Python bridge request failed: ${String(result.failure)}`);
  return new Response(String(result.body),{status:Number(result.status),headers:{"Content-Type":"application/json"}});
 };
 const download:typeof fetch=async address=>{
  const result=await send({image:String(address)});
  return new Response(Buffer.from(String(result.bytes),"base64"),{headers:{"Content-Type":"image/png"}});
 };
 return {fetcher,download,drain:()=>send({drain:true}),async close(){
  const ended=once(child,"exit");child.stdin.end(JSON.stringify({stop:true})+"\n");
  const timer=setTimeout(()=>child.kill(),10000);
  try{const [code]=await ended;if(code!==0)throw Error(`Python bridge cleanup failed: ${stderr}`);}finally{clearTimeout(timer);lines.close();}
 }};
}
