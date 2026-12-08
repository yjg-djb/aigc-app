import {createHash} from "node:crypto";
import type {Database} from "../core/database.ts";
import type {ContentRepository} from "../context/content-community.ts";
import {contentError} from "../context/content-community.ts";
import type {PlatformSupervisionRepository} from "../context/platform-supervision.ts";
import {publicationReviewResponse} from "../storage/postgres/content-community-repository.ts";

const failures:Record<string,readonly [string,number,string]>={
  PUBLICATION_REVIEW_DENIED:["当前账号没有该平台权限",403,"PLATFORM_PERMISSION_DENIED"],
  PUBLICATION_INPUT:["请核对审核内容和版本",400,"PUBLICATION_INPUT_INVALID"],
  PUBLICATION_STATE_CONFLICT:["审核状态已经变化，请刷新",409,"CONTENT_PUBLICATION_REVIEW_CONFLICT"],
  PUBLICATION_SETTINGS_CONFLICT:["审核配置已变化，请刷新",409,"SUPERVISION_VERSION_CONFLICT"],
  PUBLICATION_KEY_CONFLICT:["幂等键已用于其他操作",409,"CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT"],
  PUBLICATION_AUDIT_CONFLICT:["发布治理事件缺少匹配的审计记录",409,"CONTENT_PUBLICATION_AUDIT_INVALID"],
  PUBLICATION_VIDEO_REQUIRED:["视频作品缺少已上传的视频素材",409,"CONTENT_VIDEO_ASSET_REQUIRED"],
  PUBLICATION_VIDEO_CONFLICT:["视频引用必须来自当前作品登记的视频素材",409,"CONTENT_VIDEO_ASSET_TYPE_CONFLICT"],
};

export function publicationOperations(db: Database) {
  async function command(sql:string,values:readonly unknown[]) {
    try {
      const result=(await db.query<{item:Record<string,unknown>}>(sql,values)).rows[0]?.item;
      if(!result)throw contentError("审核结果读取失败",500);
      return result;
    } catch(error) {
      const failure=error instanceof Error && "code" in error && error.code==="P0001" ? failures[error.message] : undefined;
      if(failure)throw contentError(...failure);
      throw error;
    }
  }
  const reviewSql="select ido_management_ops.review_publication($1,$2,$3,$4,$5,$6,$7) item";
  const reviews:Pick<ContentRepository,"reviewPublication"|"reviewPublicationAppeal">={
    async reviewPublication(_actor,id,action,reason,key,fp,expected) {
      return publicationReviewResponse(await command(reviewSql,["review",id,action,reason,key,fp,expected??null]));
    },
    reviewPublicationAppeal(_actor,id,action,reason,key,fp) {
      return command(reviewSql,["appeal",id,action,reason,key,fp,null]);
    },
  };
  const settings:Pick<PlatformSupervisionRepository,"updateContentSettings">={
    updateContentSettings(_actor,requireReview,version,reason,key) {
      const fp=createHash("sha256").update(JSON.stringify({requireReview,version,reason})).digest("hex");
      return command("select ido_management_ops.configure_publications($1,$2,$3,$4,$5) item",[requireReview,version,reason,key,fp]);
    },
  };
  return {reviews,settings};
}
