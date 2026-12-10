import { chmodSync,lstatSync,realpathSync,unlinkSync } from "node:fs";
import { createServer,type IncomingMessage,type ServerResponse } from "node:http";
import { connect } from "node:net";
import { dirname } from "node:path";
import { readAlipayLocalText } from "./alipay-local-material.mjs";

export function privateText(file:string,limit:number):string {
  const stat=lstatSync(file);
  if (!stat.isFile() || (process.platform!=="win32" && (stat.mode & 0o077)!==0)) throw Error("IDENTITY_PRIVATE_FILE_REQUIRED");
  return readAlipayLocalText(file,limit,true).trim();
}

export async function readLimited(message:IncomingMessage,limit:number): Promise<Buffer> {
  const chunks:Buffer[]=[]; let size=0;
  for await(const chunk of message) {
    size+=chunk.length;
    if (size>limit) throw Error("IDENTITY_MESSAGE_TOO_LARGE");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
export function checkPrivateSocket(path:string){
    const dir=dirname(path), parent=lstatSync(dir), socket=lstatSync(path);
    if(!parent.isDirectory() || realpathSync(dir)!==dir || (parent.mode & 0o027)!==0 || !socket.isSocket() ||
      socket.uid!==parent.uid || (socket.mode & 0o777)!==0o660) throw Error("IDENTITY_SOCKET_PERMISSION_MISMATCH");
}

export async function bindPrivate(path:string,handler:(req:IncomingMessage,res:ServerResponse)=>Promise<void>) {
  const parent=dirname(path), dir=lstatSync(parent);
  if(!dir.isDirectory() || realpathSync(parent)!==parent || (dir.mode & 0o027)!==0 || dir.uid!==process.getuid?.())
    throw Error("IDENTITY_SOCKET_DIRECTORY_UNSAFE");
  // Only the service owner can change this directory. Recover an orphaned socket after an ungraceful restart.
  if (lstatSync(path,{throwIfNoEntry:false})) {
    const old=lstatSync(path);
    if(!old.isSocket() || old.uid!==dir.uid) throw Error("IDENTITY_SOCKET_PATH_OCCUPIED");
    const live=await new Promise<boolean>((resolve,reject)=>{
      const probe=connect(path);probe.setTimeout(2000,()=>probe.destroy(Error("IDENTITY_SOCKET_PROBE_TIMEOUT")));
      probe.once("connect",()=>{probe.destroy();resolve(true);});
      probe.once("error",(error:NodeJS.ErrnoException)=>error.code==="ECONNREFUSED"?resolve(false):reject(error));
    });
    if(live || lstatSync(path).ino!==old.ino) throw Error("IDENTITY_SOCKET_ALREADY_IN_USE");
    unlinkSync(path);
  }
  const server=createServer({maxHeaderSize:8192,headersTimeout:5000,requestTimeout:35000},(req,res)=>{
    void handler(req,res).catch(()=>{if(!res.headersSent && !res.destroyed){res.writeHead(503,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify({error:"temporarily_unavailable"}));};});
  });
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(path,()=>{server.removeListener("error",reject);resolve();});});
  try { chmodSync(path,0o660); } catch(error){server.close();throw error;}
  return ()=>new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}

