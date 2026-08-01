import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe,expect,it } from "vitest";

import {
  assertRecentAccountSession,
  getLocalAccountCenter,
  normalizeAccountProfileInput,
  publicAccountCenter,
  requestLocalAccountDeletion,
  updateLocalAccountProfile,
} from "../../server/services/account-lifecycle.mjs";

const userId="11111111-1111-4111-8111-111111111111";

describe("account lifecycle service boundary",()=>{
  it("restricts avatar paths to the authenticated account and bounds public fields",()=>{
    expect(()=>normalizeAccountProfileInput({ expected_version:1,display_name:"用户",bio:"简介",avatar_url:"https://example.com/avatar.webp",avatar_object_path:`22222222-2222-4222-8222-222222222222/avatar.webp`,idempotency_key:"33333333-3333-4333-8333-333333333333" },userId)).toThrow(/当前账号目录/);
    const result=publicAccountCenter({ profile:{ display_name:"A".repeat(80),profile_version:2,internal_role:"admin" },preferences:{},exports:[],deletion:null });
    expect(result.profile.display_name).toHaveLength(40);
    expect(result.profile).not.toHaveProperty("internal_role");
  });

  it("uses recent authentication methods instead of refresh-token issue time for destructive actions",()=>{
    const now=Math.floor(Date.now()/1000);
    expect(()=>assertRecentAccountSession({ id:userId },{ sub:userId,iat:now,aal:"aal2",amr:[{ method:"token_refresh",timestamp:now }] })).toThrow(/重新登录/);
    expect(()=>assertRecentAccountSession({ id:userId },{ sub:userId,iat:now,aal:"aal1",amr:[{ method:"password",timestamp:now-601 },{ method:"token_refresh",timestamp:now }] })).toThrow(/重新登录/);
    expect(()=>assertRecentAccountSession({ id:userId },{ sub:userId,iat:now-601,aal:"aal2",amr:[{ method:"totp",timestamp:now }] })).not.toThrow();
    expect(()=>assertRecentAccountSession({ id:userId },{ sub:userId,iat:now,aal:"aal1",amr:[{ method:"password",timestamp:now }] })).not.toThrow();
  });

  it("keeps local profile updates versioned and deletion cancellable during cooling off",()=>{
    const db={ accountProfiles:[],accountPreferences:[],accountDataExportJobs:[],accountDeletionRequests:[] };
    const user={ id:userId,email:"owner@example.com",user_metadata:{} };
    const center=getLocalAccountCenter(db,user);
    const input=normalizeAccountProfileInput({ expected_version:center.profile.version,display_name:"新昵称",bio:"新简介",avatar_url:null,avatar_object_path:null,idempotency_key:"33333333-3333-4333-8333-333333333333" },userId);
    expect(updateLocalAccountProfile(db,user,input)).toMatchObject({ display_name:"新昵称",version:2 });
    expect(()=>updateLocalAccountProfile(db,user,input)).toThrow(/其他设备/);
    const deletion=requestLocalAccountDeletion(db,userId);
    expect(deletion.status).toBe("scheduled");
    expect(Date.parse(deletion.scheduled_for)-Date.parse(deletion.requested_at)).toBe(7*86400000);
  });
});

describe("account lifecycle migration contract",()=>{
  it("keeps account data server-owned and uses leased worker queues",async()=>{
    const sql=await readFile(path.join(process.cwd(),"supabase/migrations/20260730154658_add_account_profile_privacy_lifecycle.sql"),"utf8");
    expect(sql).toMatch(/alter table public\.account_preferences enable row level security/i);
    expect(sql).toMatch(/revoke all on table public\.account_preferences[\s\S]*from public, anon, authenticated, service_role/i);
    expect(sql).toMatch(/for update skip locked/i);
    expect(sql).toMatch(/account_deletion_requests_one_active_idx[\s\S]*where user_id is not null and status in \('scheduled','executing'\)/i);
    expect(sql).toMatch(/interval '7 days'/i);
    expect(sql).toMatch(/owner_id = \(select auth\.uid\(\)\)::text/i);
    expect(sql).toMatch(/active account session boundary[\s\S]*as restrictive for all to authenticated/i);
    expect(sql).toMatch(/ACCOUNT_DELETION_STORE_OWNER/i);
    expect(sql).toMatch(/ACCOUNT_DELETION_PRIVILEGED_ACCOUNT/i);
    expect(sql).toMatch(/account_status='deleted'/i);
    expect(sql).not.toMatch(/grant (?:insert|update|delete) on table public\.account_[\s\S]*to (?:anon|authenticated)/i);
    expect(sql).not.toMatch(/grant execute on function public\.(?:update_account|request_account|cancel_account|claim_account|finish_account)[\s\S]*to authenticated/i);
  });

  it("soft-deletes auth only on the worker and exports every paginated row",async()=>{
    const worker=await readFile(path.join(process.cwd(),"server/services/account-worker.mjs"),"utf8");
    expect(worker).toMatch(/should_soft_delete:true/i);
    expect(worker).toMatch(/ACCOUNT_EXPORT_PAGE_SIZE=500/i);
    expect(worker).toMatch(/offset=\$\{offset\}/i);
    expect(worker).not.toMatch(/limit=1000/i);
  });
});
