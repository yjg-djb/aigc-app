import { Readable } from "node:stream";
import { beforeEach,describe,expect,it,vi } from "vitest";

const auth=vi.hoisted(() => ({ requestUserId:vi.fn() }));
const repository=vi.hoisted(() => ({ readLocalDb:vi.fn(),writeLocalDb:vi.fn(),supabaseRequest:vi.fn() }));

vi.mock("../../server/auth.mjs",() => ({ optionalRequestUser:vi.fn(),requestUserId:auth.requestUserId }));
vi.mock("../../server/config.mjs",async importOriginal => ({ ...(await importOriginal()),configured:{ database:true } }));
vi.mock("../../server/repositories/data.mjs",() => repository);

import { handleContentInteractionRoutes } from "../../server/routes/content-interactions.mjs";

const userId="11111111-1111-4111-8111-111111111111";
const creationId="22222222-2222-4222-8222-222222222222";
const commentId="33333333-3333-4333-8333-333333333333";

function request(body) {
  const req=Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method="POST";
  return req;
}

function recorder() {
  let status,payload;
  return { response:{ writeHead(value) { status=value; },end(body) { payload=JSON.parse(body); } },result:() => ({ status,payload }) };
}

describe("database comment policy boundary",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requestUserId.mockResolvedValue(userId);
  });

  it("passes the complete policy snapshot into the atomic comment RPC",async () => {
    const assessment={ decision:"review",rule_ids:["44444444-4444-4444-8444-444444444444"],matched_count:1,rule_ids_truncated:false,policy_version:"e".repeat(32) };
    repository.supabaseRequest
      .mockResolvedValueOnce([assessment])
      .mockResolvedValueOnce(commentId)
      .mockResolvedValueOnce([{ id:commentId,creation_id:creationId,parent_id:null,user_id:userId,body:"请核对品牌授权",status:"published",moderation_status:"reviewing",created_at:"2026-08-01T01:00:00.000Z" }])
      .mockResolvedValueOnce([{ display_name:"测试用户",avatar_url:null }]);
    const output=recorder();

    await handleContentInteractionRoutes(
      request({ body:"请核对品牌授权",idempotency_key:"comment-key-001" }),
      output.response,
      new URL(`http://localhost/api/content/creations/${creationId}/comments`),
    );

    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(2,"rpc/create_content_comment_idempotent_v2",{
      method:"POST",
      body:expect.objectContaining({
        p_creation_id:creationId,p_user_id:userId,p_body:"请核对品牌授权",
        p_normalized_policy_text:"请核对品牌授权",p_policy_decision:"review",
        p_policy_rule_ids:assessment.rule_ids,p_policy_matched_count:1,
        p_policy_rule_ids_truncated:false,p_policy_version:"e".repeat(32),
      }),
    });
    expect(output.result()).toMatchObject({ status:201,payload:{ id:commentId,body:"请核对品牌授权" } });
  });

  it("lets the database resolve an idempotent replay before returning a new block decision",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([{ decision:"block",rule_ids:["44444444-4444-4444-8444-444444444444"],matched_count:1,rule_ids_truncated:false,policy_version:"f".repeat(32) }])
      .mockRejectedValueOnce(new Error("SENSITIVE_POLICY_BLOCKED"));

    await expect(handleContentInteractionRoutes(
      request({ body:"阻断评论",idempotency_key:"comment-key-002" }),recorder().response,
      new URL(`http://localhost/api/content/creations/${creationId}/comments`),
    )).rejects.toMatchObject({ statusCode:422,code:"SENSITIVE_POLICY_BLOCKED",expose:true });
    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(2,"rpc/create_content_comment_idempotent_v2",expect.any(Object));
  });

  it("fails closed when the atomic comment RPC is unavailable",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([{ decision:"allow",rule_ids:[],matched_count:0,rule_ids_truncated:false,policy_version:"a".repeat(32) }])
      .mockRejectedValueOnce(Object.assign(new Error("function missing from schema cache"),{ code:"PGRST202" }));

    await expect(handleContentInteractionRoutes(
      request({ body:"普通评论",idempotency_key:"comment-key-003" }),recorder().response,
      new URL(`http://localhost/api/content/creations/${creationId}/comments`),
    )).rejects.toMatchObject({ statusCode:503,code:"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE",expose:true });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });
});
