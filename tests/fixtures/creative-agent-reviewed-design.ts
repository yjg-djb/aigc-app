import { createHash,randomUUID } from "node:crypto";

export function reviewedDesignWire(asset:{artifactId:string;sha256:string;byteLength:number;contentType:string}){
  const url="https://synthetic.invalid/reviewed-design.png",reviewId=randomUUID();
  const identity={fingerprint_version:"1.0",specialist_skill_id:"apparel.ski_apparel",product_form:"滑雪服",
    ...Object.fromEntries(["locked_requirements","silhouette_locks","construction_locks","palette","materials","design_elements","placements","protected_zones","required_views","allowed_presentation_changes","forbidden_presentation_changes"].map(key=>[key,[]]))};
  const brief={title:"蓝色滑雪服",user_request:"保留口袋",identity_fingerprint:identity};
  return {reviewId,brief,result:{creative_agent:{design_brief:brief},image_agent:{quality:{passed:true},
    images:[{asset_id:asset.artifactId,url,mime_type:asset.contentType,content_sha256:asset.sha256,byte_length:asset.byteLength}],
    asset_reviews:[{review_id:reviewId,asset_id:asset.artifactId,reference_sha256:createHash("sha256").update(url).digest("hex"),content_sha256:asset.sha256,
      quality:{passed:true},visual_review:{reviewed:true,passed:true}}]}}};
}
