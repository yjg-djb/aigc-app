import { afterEach, describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createMemoryAccountRepository } from "../../server/storage/memory/account-repository.ts";

async function account() {
  const repository=createMemoryAccountRepository(),id=crypto.randomUUID();
  const principal:IdentityPrincipal={accountId:id,subject:id,issuer:"https://synthetic.invalid",email:null,displayName:"资料副本测试",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};
  await repository.ensureIdentity(principal);return {repository,id};
}
afterEach(()=>vi.useRealTimers());
describe("account export policy parity",()=>{
  it("limits a rolling day to three new requests while keeping original-key replay",async()=>{
    vi.useFakeTimers();vi.setSystemTime(new Date("2026-10-30T00:00:00Z"));
    const {repository,id}=await account(),key=crypto.randomUUID();
    const first=await repository.requestExport(id,key,"first");
    await repository.requestExport(id,crypto.randomUUID(),"second");await repository.requestExport(id,crypto.randomUUID(),"third");
    await expect(repository.requestExport(id,crypto.randomUUID(),"fourth")).rejects.toMatchObject({code:"ACCOUNT_EXPORT_RATE_LIMITED"});
    await expect(repository.requestExport(id,key,"first")).resolves.toEqual(first);
    vi.setSystemTime(new Date("2026-10-31T00:00:01Z"));await expect(repository.requestExport(id,crypto.randomUUID(),"next-day")).resolves.toMatchObject({status:"ready"});
  });
  it("marks an expired export unavailable even if the clock later moves backwards",async()=>{
    vi.useFakeTimers();vi.setSystemTime(new Date("2026-10-30T00:00:00Z"));const {repository,id}=await account();
    const item=await repository.requestExport(id,crypto.randomUUID(),"expiry");
    vi.setSystemTime(new Date("2026-10-31T00:00:00Z"));await expect(repository.downloadExport(id,item.id)).rejects.toMatchObject({code:"ACCOUNT_EXPORT_NOT_READY"});
    expect((await repository.getCenter(id)).exports[0]?.status).toBe("expired");
    vi.setSystemTime(new Date("2026-10-30T00:00:00Z"));await expect(repository.downloadExport(id,item.id)).rejects.toMatchObject({code:"ACCOUNT_EXPORT_NOT_READY"});
  });
  it("reports UTF-8 bytes for Chinese profile text",async()=>{
    const {repository,id}=await account();const item=await repository.requestExport(id,crypto.randomUUID(),"bytes");const file=await repository.downloadExport(id,item.id);
    expect(item.size_bytes).toBe(Buffer.byteLength(JSON.stringify(file.inline_data),"utf8"));
    expect(item.size_bytes).toBeGreaterThan(JSON.stringify(file.inline_data).length);
  });
});
