import { Readable } from "node:stream";
import { beforeEach,describe,expect,it,vi } from "vitest";

const auth=vi.hoisted(() => ({ requestUserId:vi.fn() }));
const repository=vi.hoisted(() => ({ readLocalDb:vi.fn(),writeLocalDb:vi.fn(),supabaseRequest:vi.fn() }));

vi.mock("../../server/auth.mjs",() => ({
  optionalRequestUser:vi.fn(),
  requestUserId:auth.requestUserId,
  requirePlatformPermission:vi.fn(),
}));
vi.mock("../../server/config.mjs",async importOriginal => ({
  ...(await importOriginal()),
  configured:{ database:true },
}));
vi.mock("../../server/repositories/data.mjs",() => repository);

import { handleContentPublicationRoutes } from "../../server/routes/content-publication.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const creationId="22222222-2222-4222-8222-222222222222";

function creation(overrides={}) {
  return {
    id:creationId,user_id:ownerId,product_id:null,status:"completed",title:"城市夹克",
    payload:{ item:{ img:`/generated/${creationId}.webp` } },publication_status:"private",
    publication_version:0,moderation_status:"active",updated_at:"2026-07-31T16:00:00.000Z",
    ...overrides,
  };
}

function request(body) {
  const req=Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method="POST";
  return req;
}

function recorder() {
  let status,payload;
  return { response:{ writeHead(value) { status=value; },end(body) { payload=JSON.parse(body); } },result:() => ({ status,payload }) };
}

describe("database content publication policy boundary",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requestUserId.mockResolvedValue(ownerId);
  });

  it("passes the complete current policy snapshot into the atomic publication RPC",async () => {
    const assessment={ decision:"review",rule_ids:["33333333-3333-4333-8333-333333333333"],matched_count:1,rule_ids_truncated:false,policy_version:"b".repeat(32) };
    repository.supabaseRequest
      .mockResolvedValueOnce([creation()])
      .mockResolvedValueOnce([assessment])
      .mockResolvedValueOnce(creationId)
      .mockResolvedValueOnce([creation({ publication_status:"pending_review",publication_version:1 })])
      .mockResolvedValueOnce([]);
    const output=recorder();

    await handleContentPublicationRoutes(request({
      creation_id:creationId,title:"城市夹克",body:"公开设计说明",content_kind:"product",
      expected_version:0,idempotency_key:"publish-key-001",
    }),output.response,new URL("http://localhost/api/content/publications"));

    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(3,"rpc/upsert_content_publication_idempotent_v2",{
      method:"POST",
      body:expect.objectContaining({
        p_creation_id:creationId,p_owner_id:ownerId,p_normalized_policy_text:"城市夹克 公开设计说明",
        p_policy_decision:"review",p_policy_rule_ids:assessment.rule_ids,p_policy_matched_count:1,
        p_policy_rule_ids_truncated:false,p_policy_version:"b".repeat(32),
      }),
    });
    expect(output.result().status).toBe(201);
  });

  it("lets the atomic RPC resolve a replay before rejecting a newly blocked policy snapshot",async () => {
    const assessment={ decision:"block",rule_ids:["33333333-3333-4333-8333-333333333333"],matched_count:1,rule_ids_truncated:false,policy_version:"c".repeat(32) };
    repository.supabaseRequest
      .mockResolvedValueOnce([creation()])
      .mockResolvedValueOnce([assessment])
      .mockRejectedValueOnce(new Error("SENSITIVE_POLICY_BLOCKED"));

    await expect(handleContentPublicationRoutes(request({
      creation_id:creationId,title:"城市夹克",body:"公开设计说明",content_kind:"product",
      expected_version:0,idempotency_key:"publish-key-002",
    }),recorder().response,new URL("http://localhost/api/content/publications")))
      .rejects.toMatchObject({ statusCode:422,code:"SENSITIVE_POLICY_BLOCKED",expose:true });
    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(3,"rpc/upsert_content_publication_idempotent_v2",expect.any(Object));
  });

  it("fails closed when the atomic RPC is absent from the database schema",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([creation()])
      .mockResolvedValueOnce([{ decision:"allow",rule_ids:[],matched_count:0,rule_ids_truncated:false,policy_version:"d".repeat(32) }])
      .mockRejectedValueOnce(Object.assign(new Error("function missing from schema cache"),{ code:"PGRST202" }));

    await expect(handleContentPublicationRoutes(request({
      creation_id:creationId,title:"城市夹克",body:"公开设计说明",content_kind:"product",
      expected_version:0,idempotency_key:"publish-key-003",
    }),recorder().response,new URL("http://localhost/api/content/publications")))
      .rejects.toMatchObject({ statusCode:503,code:"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE",expose:true });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });
});
