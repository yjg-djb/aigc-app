export type ContentReactionKind="like"|"save";
export type ContentShareChannel="wechat"|"poster"|"link"|"download";
export type ContentResourceType="creation"|"comment";
export type ContentReportCategory="illegal"|"abuse"|"infringement"|"spam"|"privacy"|"misleading"|"other";

export type ContentFeedItem={
  id:string;kind:"product"|"scene"|"video";title:string;body:string;cover_url:string|null;video_url?:string|null;
  author:{id:string;name:string;avatar_url?:string|null};related_product_ids:string[];publication_version:number;published_at:string;
  like_count:number;comment_count:number;share_count:number;viewer_liked:boolean;viewer_saved:boolean;viewer_following:boolean;
};
export type ContentFeedPage={items:ContentFeedItem[];next_cursor?:string|null};
export type ContentComment={id:string;creation_id:string;parent_id?:string|null;author:{id:string;name:string;avatar_url?:string|null};body:string;moderation_status:"active"|"reviewing"|"hidden";presentation_state:"active"|"reviewing"|"hidden"|"deleted";viewer_can_delete:boolean;created_at:string};
export type ContentCommentPage={items:ContentComment[];next_cursor?:string|null};
export type ContentPublicationInput={title:string;body:string;content_kind:"product"|"scene"|"video";expected_version:number;cover_asset_ref?:string|null;video_asset_ref?:string|null;related_product_ids?:string[]};
export type PrivateContentPublication={id:string;title:string;body:string;kind:"product"|"scene"|"video";creation_status:string;publication_status:"draft"|"pending_review"|"published"|"rejected"|"deleted";publication_version:number;policy_decision:"allow"|"review";moderation_status:"active"|"reviewing"|"hidden";review_note?:string|null;published_at?:string|null;updated_at:string};
export type ContentPublicationAppeal={id:string;creation_id:string;publication_version:number;reason:string;status:"pending"|"approved"|"rejected"|"superseded";resolution_note?:string|null;reviewed_at?:string|null;created_at:string;updated_at:string};
export type ContentReportReceipt={id:string;resource_type:ContentResourceType;resource_id:string;category:ContentReportCategory;status:"pending"|"under_review"|"resolved"|"dismissed";created_at:string};
export type ContentCaseQueue="reported"|"reviewing"|"hidden"|"appealed"|"resolved"|"all";
export type ContentCaseResourceFilter=ContentResourceType|"all";
export type ContentCaseItem={
  id:string;resource_type:ContentResourceType;resource_id:string;category:string;details:string;status:"pending"|"under_review"|"resolved"|"dismissed";
  moderation_status:"active"|"reviewing"|"hidden";owner_id:string;content_title:string|null;content_body:string;cover_asset_ref?:string|null;video_asset_ref?:string|null;resolution:string|null;
  pending_appeal_id:string|null;pending_appeal_reason:string|null;pending_appeal_created_at:string|null;created_at:string;updated_at:string;resolved_at:string|null;
};
export type ContentModerationEvent={id:string;resource_type:ContentResourceType;resource_id:string;actor_role:string;action:string;from_status:string|null;to_status:string;reason:string|null;report_id:string|null;appeal_id:string|null;created_at:string};
export type ContentCasePage={items:ContentCaseItem[];next_cursor:string|null;has_more:boolean};
export type ContentModerationEventPage={items:ContentModerationEvent[];next_cursor:string|null;has_more:boolean};
export type ContentModerationAction="start_review"|"hide"|"dismiss"|"restore"|"appeal_reject";

