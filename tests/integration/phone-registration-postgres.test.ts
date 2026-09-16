// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresPhoneRegistrationStore } from "../../server/storage/postgres/phone-registration-store.ts";
import { createPhoneRegistrationService } from "../../server/auth/phone-registration.ts";

const connection = process.env.REGISTRATION_TEST_DATABASE_URL;
// No fallback to TEST_DATABASE_URL/DATABASE_URL. This suite creates/drops only its own local DB.
const suite = connection ? describe : describe.skip;
suite.sequential("phone registration with real PostgreSQL", () => {
  const address = new URL(connection ?? "postgres://localhost/postgres");
  if (!["localhost","127.0.0.1"].includes(address.hostname)) throw Error("LOCAL_REGISTRATION_TEST_DATABASE_REQUIRED");
  const admin = createPostgresDatabase({connectionString:connection ?? address.href});
  const name = `registration_test_${randomUUID().replaceAll("-","")}`; address.pathname = `/${name}`;
  const db = createPostgresDatabase({connectionString:address.href}), store = createPostgresPhoneRegistrationStore(db);
  let now = Date.now(), failOnce = false, calls = 0; const codes = new Map<string,string>(), identities = new Map<string,string>();
  const service = createPhoneRegistrationService({store,now:()=>now,pepper:Buffer.alloc(32,7),policy:{version:"test-v1",termsUrl:"https://example.test/terms",privacyUrl:"https://example.test/privacy"},
    delivery:{async sendVerificationCode({phone,code}) { codes.set(phone,code); }},
    registrar:{async ensure({registrationId}) { calls++; const subject = identities.get(registrationId) ?? randomUUID(); identities.set(registrationId,subject); if (failOnce) { failOnce = false; throw Error("lost identity response"); } return {subject}; }} });
  const input = (phone:string,id:string) => ({phone,challengeId:id,code:codes.get(phone)!,password:"Synthetic123456!",policyVersion:"test-v1"});
  beforeAll(async () => { await admin.query(`CREATE DATABASE ${name}`); await db.query(await readFile(new URL("../../ops/management/phone-registration.sql",import.meta.url),"utf8")); });
  afterAll(async () => { await db.close(); await admin.query(`DROP DATABASE IF EXISTS ${name}`); await admin.close(); });
  it("atomically enforces shared phone quotas across domains and concurrent sends", async () => {
    const outcomes = await Promise.allSettled(Array.from({length:8},(_,index) => service.request(index%2 ? "store" : "consumer",{phone:"13800138000"},"test-network")));
    expect(outcomes.filter(x=>x.status==="fulfilled")).toHaveLength(1);
    expect(outcomes.filter(x=>x.status==="rejected").every(x=>x.status==="rejected" && x.reason.code==="REGISTRATION_RATE_LIMITED")).toBe(true);
  });
  it("codes cannot cross domains; five incorrect attempts permanently exhaust a challenge", async () => {
    const phone = "+8613900139000", challenge = await service.request("consumer",{phone},"test-network");
    await expect(service.register("store",input(phone,challenge.challengeId))).rejects.toMatchObject({code:"REGISTRATION_INVALID"});
    const wrong = codes.get(phone) === "000000" ? "000001" : "000000";
    for(let i=0;i<5;i++) await expect(service.register("consumer",{...input(phone,challenge.challengeId),code:wrong})).rejects.toMatchObject({code:"REGISTRATION_INVALID"});
    await expect(service.register("consumer",input(phone,challenge.challengeId))).rejects.toMatchObject({code:"REGISTRATION_INVALID"});
  });
  it("creates exactly one subject despite concurrent completion, replay or duplicate-phone attempts", async () => {
    const phone = "+8613700137000", challenge = await service.request("consumer",{phone},"test-network"), body=input(phone,challenge.challengeId), before=calls;
    const outcomes = await Promise.allSettled([service.register("consumer",body),service.register("consumer",body)]);
    expect(outcomes.some(x=>x.status==="fulfilled")).toBe(true); expect(calls-before).toBe(1);
    expect(await service.register("consumer",body)).toEqual({registered:true,domain:"consumer",next:"sign_in"}); expect(calls-before).toBe(1);
    now+=61_000; const duplicate = await service.request("consumer",{phone},"test-network");
    await expect(service.register("consumer",input(phone,duplicate.challengeId))).rejects.toMatchObject({code:"REGISTRATION_EXISTS"});
    const rows = await db.query("SELECT * FROM phone_registration.bindings WHERE domain='consumer' AND phone=$1",[phone]); expect(rows.rowCount).toBe(1);
  });
  it("same phone creates a separate shop identity with no shop/platform grant", async () => {
    const phone = "+8613700137000"; now+=61_000; const challenge = await service.request("store",{phone},"test-network");
    expect(await service.register("store",input(phone,challenge.challengeId))).toEqual({registered:true,domain:"store",next:"store_authorization_required"});
    const rows = await db.query<{subject:string}>("SELECT subject FROM phone_registration.bindings WHERE phone=$1",[phone]); expect(new Set(rows.rows.map(x=>x.subject)).size).toBe(2);
    expect((await db.query("SELECT to_regclass('public.management_accounts') name")).rows[0]?.name).toBeNull();
  });
  it("reconciles an uncertain remote creation only with the same verified request", async () => {
    const phone="+8613600136000",challenge=await service.request("store",{phone},"test-network"),body=input(phone,challenge.challengeId); failOnce=true;
    await expect(service.register("store",body)).rejects.toMatchObject({code:"REGISTRATION_CONFIRMATION_REQUIRED"});
    await expect(service.register("store",{...body,password:"Different123456!"})).rejects.toMatchObject({code:"REGISTRATION_CHANGED"});
    expect(await service.register("store",body)).toMatchObject({registered:true});
    expect((await db.query("SELECT state FROM phone_registration.requests WHERE id=$1",[challenge.challengeId])).rows[0]?.state).toBe("registered");
  });
  it("rejects expired challenges, privilege injection and platform registration", async () => {
    const phone="+8613500135000",challenge=await service.request("consumer",{phone},"test-network"); now+=301_000;
    await expect(service.register("consumer",input(phone,challenge.challengeId))).rejects.toMatchObject({code:"REGISTRATION_INVALID"});
    await expect(service.request("platform",{phone},"test-network")).rejects.toMatchObject({statusCode:404});
    await expect(service.register("store",{...input(phone,challenge.challengeId),role:"super_admin"})).rejects.toMatchObject({code:"REGISTRATION_INPUT_INVALID"});
  });
  it("rejects a password that the store realm would reject without consuming the code", async () => {
    const phone = "+8613400134000", challenge = await service.request("store", { phone }, "test-network");
    for (const password of ["password123456!", "PASSWORD123456!", "Password123456", "Password!!!!!!"]) {
      await expect(service.register("store", { ...input(phone, challenge.challengeId), password })).rejects.toMatchObject({ code: "REGISTRATION_PASSWORD_INVALID" });
    }
    expect(await service.register("store", input(phone, challenge.challengeId))).toMatchObject({ registered: true });
  });
});
