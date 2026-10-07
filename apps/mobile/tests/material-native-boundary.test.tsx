import { beforeEach, expect, it, vi } from "vitest";
const t=vi.hoisted(()=>({upload:vi.fn(),cancel:vi.fn(),create:vi.fn()}));
vi.mock("expo-file-system/legacy",()=>({createUploadTask:t.create,FileSystemUploadType:{BINARY_CONTENT:0},FileSystemSessionType:{FOREGROUND:0}}));
import { assertMaterialUpload, uploadMaterialFile, type SignedMaterialUpload } from "../src/platform/network/materialFileUpload";
const file={uri:"file:///private-photo.png",name:"photo",contentType:"image/png",byteLength:100,md5:"a".repeat(32)};
const signed=():SignedMaterialUpload=>({url:"https://synthetic.oss-cn-shenzhen.aliyuncs.com/creation-materials/91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-000000000002.png",method:"PUT",expiresAt:new Date(Date.now()+300000).toISOString(),headers:{
 "authorization":"OSS4-HMAC-SHA256 Credential=synthetic/20261007/cn-shenzhen/oss/aliyun_v4_request,Signature="+"a".repeat(64),
 "content-type":"image/png","content-length":"100","cache-control":"private, no-store","x-oss-forbid-overwrite":"true","x-oss-object-acl":"private","x-oss-server-side-encryption":"AES256"}});
beforeEach(()=>{t.upload.mockReset().mockResolvedValue({status:200});t.cancel.mockReset().mockResolvedValue(undefined);t.create.mockReset().mockReturnValue({uploadAsync:t.upload,cancelAsync:t.cancel});});
it("rejects foreign origin, token headers, public objects and expired grants",()=>{
 for(const input of [{...signed(),url:"https://foreign.example/upload"},{...signed(),expiresAt:"2000-01-01"},{...signed(),headers:{...signed().headers,authorization:"Bearer app-token"}},{...signed(),headers:{...signed().headers,"x-oss-object-acl":"public-read"}}])expect(()=>assertMaterialUpload(input,file)).toThrow();
});
it("uses a native foreground URI upload, never a JS body, and treats 409 as requiring completion verification",async()=>{
 const signal=new AbortController().signal;t.upload.mockResolvedValue({status:409});
 await uploadMaterialFile(file,signed(),signal,()=>{});
 expect(t.create.mock.calls[0]![1]).toBe(file.uri);
 expect(t.create.mock.calls[0]![2]).toMatchObject({uploadType:0,sessionType:0,httpMethod:"PUT"});
 expect(t.create.mock.calls[0]![2]).not.toHaveProperty("body");
});
it("failed native uploads do not report success",async()=>{
 t.upload.mockResolvedValue({status:500});
 await expect(uploadMaterialFile(file,signed(),new AbortController().signal,()=>{})).rejects.toMatchObject({code:"MATERIAL_UPLOAD_FAILED"});
});
