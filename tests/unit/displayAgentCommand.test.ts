import { afterEach,describe,expect,it,vi } from "vitest";
import { captureDisplayAgentCommand,displayIdentityDigest } from "../../server/context/display-agent-command.ts";
import { createDisplayAgentPreparationService } from "../../server/orchestration/display-agent-preparation-service.ts";
import { privateResultKey,type PrivateResultRecord } from "../../server/context/ai-private-result.ts";

const id="a7000000-0000-4000-8000-000000000001",other="a7000000-0000-4000-8000-000000000002";
const fingerprint=()=>({fingerprint_version:"1.0",specialist_skill_id:"apparel.ski_apparel",product_form:"滑雪服",locked_requirements:["蓝色😀"],silhouette_locks:[],construction_locks:[],palette:[],materials:[],design_elements:[],placements:[],protected_zones:[],required_views:[],allowed_presentation_changes:[],forbidden_presentation_changes:[]});
function fixture(){
  const identity=fingerprint(),digest=displayIdentityDigest(JSON.stringify(identity));
  const record={handle:{confirmation_id:id,source_task_id:other,source_task_version:2,identity_fingerprint_sha256:digest},
    design_asset:{asset_id:id,url:"https://media.example.test/design",mime_type:"image/png",expires_at:"2026-09-10T00:00:00Z"},
    design_brief:{title:"滑雪服",user_request:"蓝色滑雪服",identity_fingerprint:identity,design_spec:{must_have:["口袋"]}},
    identity_fingerprint:identity,visual_review_passed:true,quality_gate_passed:true,confirmed_at:"2026-09-08T00:00:00Z"};
  const options={userId:id,projectId:other,selection:{confirmationId:id,sourceTaskId:other,sourceTaskVersion:2,identityFingerprintSha256:digest,outputs:["model_display","scene"] as ("model_display"|"scene"|"poster")[],scene:"雪地"},
    confirmedRecordJson:JSON.stringify(record),modelReferenceUrl:"https://media.example.test/model",now:Date.parse("2026-09-09T00:00:00Z")};
  return {record,options};
}
describe("independent display Agent preparation",()=>{
  it("preserves confirmed design and passes the selected model and scene to PresentationAgent",()=>{
    const {options,record}=fixture(),command=captureDisplayAgentCommand(options),body=JSON.parse(command.body);
    expect(body.design_brief).toEqual(record.design_brief);
    expect(body).toEqual({user_id:id,project_id:other,design_asset:{url:record.design_asset.url,mime_type:"image/png"},design_brief:record.design_brief,
      options:{auto_select_outputs:false,generate_model_display:true,generate_scene:true,generate_poster:false,scene_description:"雪地",model_reference_url:options.modelReferenceUrl}});
    expect(command).toMatchObject({confirmationId:id,sourceTaskId:other,sourceTaskVersion:2});
    options.selection.scene="city";expect(JSON.parse(command.body).options.scene_description).toBe("雪地");
  });
  it("does not generate a model when only scene is selected",()=>{
    const {options}=fixture();options.selection.outputs=["scene"];
    const command=captureDisplayAgentCommand({...options,modelReferenceUrl:undefined});
    expect(JSON.parse(command.body).options).toEqual({auto_select_outputs:false,generate_model_display:false,generate_scene:true,generate_poster:false,scene_description:"雪地"});
  });
  it.each(["confirmationId","sourceTaskId","sourceTaskVersion","identityFingerprintSha256"] as const)("rejects stale or mismatched %s",key=>{
    const {options}=fixture();const selection={...options.selection,[key]:key==="sourceTaskVersion"?3:key==="identityFingerprintSha256"?"0".repeat(64):key==="confirmationId"?other:id};
    expect(()=>captureDisplayAgentCommand({...options,selection})).toThrow();
  });
  it.each(["visual_review_passed","quality_gate_passed"] as const)("requires %s",key=>{
    const {record,options}=fixture();record[key]=false;
    expect(()=>captureDisplayAgentCommand({...options,confirmedRecordJson:JSON.stringify(record)})).toThrow(expect.objectContaining({code:"AI_DISPLAY_DESIGN_REVIEW_REQUIRED"}));
  });
  it("rejects independently replaced brief fingerprint",()=>{
    const {record,options}=fixture();record.design_brief.identity_fingerprint={...fingerprint(),locked_requirements:["red"]};
    expect(()=>captureDisplayAgentCommand({...options,confirmedRecordJson:JSON.stringify(record)})).toThrow(expect.objectContaining({code:"AI_DISPLAY_IDENTITY_MISMATCH"}));
  });
  it.each(["http://media.example.test/image","data:image/png;base64,AA","https://secret@media.example.test/image"])("rejects unsafe asset reference %s",url=>{
    const {record,options}=fixture();record.design_asset.url=url;
    expect(()=>captureDisplayAgentCommand({...options,confirmedRecordJson:JSON.stringify(record)})).toThrow();
  });
  it("rejects missing model, repeated outputs and expired designs",()=>{
    const {options}=fixture();
    expect(()=>captureDisplayAgentCommand({...options,modelReferenceUrl:undefined})).toThrow(expect.objectContaining({code:"AI_DISPLAY_MODEL_REQUIRED"}));
    expect(()=>captureDisplayAgentCommand({...options,selection:{...options.selection,outputs:["scene","scene"]}})).toThrow();
    expect(()=>captureDisplayAgentCommand({...options,now:Date.parse("2026-09-10T00:00:00Z")})).toThrow(expect.objectContaining({code:"AI_DISPLAY_DESIGN_EXPIRED"}));
  });
  it("canonicalizes key order but never array order or design meaning",()=>{
    const value=fingerprint(),digest=displayIdentityDigest(JSON.stringify(value));
    // Python 3 stdlib: ensure_ascii=False, separators=(',', ':'), sort_keys=True.
    expect(digest).toBe("063f65a01eef38380ee6556674b66e8397e4eb6c3faee224c3b04525d2016075");
    expect(displayIdentityDigest(JSON.stringify(Object.fromEntries(Object.entries(value).reverse())))).toBe(digest);
    expect(displayIdentityDigest(JSON.stringify({...value,locked_requirements:["red"]}))).not.toBe(digest);
    for(const changed of [{...value,extra:true},{...value,fingerprint_version:"2.0"},{...value,locked_requirements:["\ud800"]},{...value,palette:undefined}])expect(()=>displayIdentityDigest(JSON.stringify(changed))).toThrow();
  });
});

afterEach(()=>vi.restoreAllMocks());
function preparation(){
  const {record,options}=fixture();vi.spyOn(Date,"now").mockReturnValue(options.now);
  const descriptor={userId:id,generationId:other,sha256:"a".repeat(64),byteLength:100,contentType:"image/png" as const,expiresAt:record.design_asset.expires_at};
  const result:PrivateResultRecord={...descriptor,objectKey:privateResultKey(descriptor)};
  const source={userId:id,projectId:other,generationId:other,recordJson:JSON.stringify({...record,design_asset:{...record.design_asset,sha256:descriptor.sha256}})};
  const resolve=vi.fn(async()=>source),authorize=vi.fn(async()=>result),model=vi.fn(async()=>({url:options.modelReferenceUrl}));
  return {source,result,resolve,authorize,model,options,service:createDisplayAgentPreparationService({resolve},{authorize},{resolve:model})};
}
describe("owned display preparation",()=>{
  it("bounds dispatch by the earlier model capability expiry",async()=>{
    const h=preparation(),expiresAt=new Date(h.options.now+60000).toISOString();
    const service=createDisplayAgentPreparationService({resolve:h.resolve},{authorize:h.authorize},{async resolve(){return {url:h.options.modelReferenceUrl,expiresAt};}});
    expect((await service.prepare(id,other,h.options.selection,id)).designReferenceExpiresAt).toBe(expiresAt);
  });
  it.each(["invalid","2026-09-09T00:00:00Z"])("refuses a model capability with unusable expiry %s",async expiresAt=>{
    const h=preparation();
    const service=createDisplayAgentPreparationService({resolve:h.resolve},{authorize:h.authorize},{async resolve(){return {url:h.options.modelReferenceUrl,expiresAt};}});
    await expect(service.prepare(id,other,h.options.selection,id)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_UNAVAILABLE"});
  });
  it("resolves selected model by ID and checks source access again before returning",async()=>{
    const h=preparation(),result=await h.service.prepare(id,other,h.options.selection,id);
    expect(JSON.parse(result.body).options.model_reference_url).toBe(h.options.modelReferenceUrl);
    expect(h.model).toHaveBeenCalledWith(id,id);expect(h.authorize).toHaveBeenCalledTimes(2);expect(h.resolve).toHaveBeenCalledTimes(2);
  });
  it("refuses a foreign confirmation before resolving private media",async()=>{
    const h=preparation();h.resolve.mockResolvedValue({...h.source,userId:other});
    await expect(h.service.prepare(id,other,h.options.selection,id)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_UNAVAILABLE"});
    expect(h.authorize).not.toHaveBeenCalled();expect(h.model).not.toHaveBeenCalled();
  });
  it("rejects an asset hash that differs from the authorized private result",async()=>{
    const h=preparation(),record=JSON.parse(h.source.recordJson);record.design_asset.sha256="b".repeat(64);
    h.resolve.mockResolvedValue({...h.source,recordJson:JSON.stringify(record)});
    await expect(h.service.prepare(id,other,h.options.selection,id)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_UNAVAILABLE"});
    expect(h.model).not.toHaveBeenCalled();
  });
  it("does not return a command after source revocation during model resolution",async()=>{
    const h=preparation();h.authorize.mockResolvedValueOnce(h.result).mockRejectedValueOnce(new Error("synthetic revoked"));
    await expect(h.service.prepare(id,other,h.options.selection,id)).rejects.toThrow("synthetic revoked");
  });
  it("rejects a confirmation changed while preparing",async()=>{
    const h=preparation();h.resolve.mockResolvedValueOnce(h.source).mockResolvedValueOnce({...h.source,generationId:id});
    await expect(h.service.prepare(id,other,h.options.selection,id)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_UNAVAILABLE"});
  });
  it("allows only delivery reference rotation and uses the final reference",async()=>{
    const h=preparation(),record=JSON.parse(h.source.recordJson);record.design_asset.url="https://media.example.test/refreshed";
    h.resolve.mockResolvedValueOnce(h.source).mockResolvedValueOnce({...h.source,recordJson:JSON.stringify(record)});
    const command=await h.service.prepare(id,other,h.options.selection,id);
    expect(JSON.parse(command.body).design_asset.url).toBe(record.design_asset.url);
  });
  it.each(["brief","hash","review","asset-id"])("rejects changed %s while refreshing the reference",async field=>{
    const h=preparation(),record=JSON.parse(h.source.recordJson);record.design_asset.url="https://media.example.test/refreshed";
    if(field==="brief")record.design_brief.title="changed";
    if(field==="hash")record.design_asset.sha256="b".repeat(64);
    if(field==="review")record.visual_review_passed=false;
    if(field==="asset-id")record.design_asset.asset_id=other;
    h.resolve.mockResolvedValueOnce(h.source).mockResolvedValueOnce({...h.source,recordJson:JSON.stringify(record)});
    await expect(h.service.prepare(id,other,h.options.selection,id)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_UNAVAILABLE"});
  });
  it("stops before IO when cancelled and after pending model resolution",async()=>{
    const h=preparation(),stopped=new AbortController();stopped.abort();
    await expect(h.service.prepare(id,other,h.options.selection,id,stopped.signal)).rejects.toThrow();expect(h.resolve).not.toHaveBeenCalled();
    const controller=new AbortController();h.model.mockImplementation(async()=>{controller.abort();return {url:h.options.modelReferenceUrl};});
    await expect(h.service.prepare(id,other,h.options.selection,id,controller.signal)).rejects.toThrow();
    expect(h.authorize).toHaveBeenCalledOnce();
  });
});
