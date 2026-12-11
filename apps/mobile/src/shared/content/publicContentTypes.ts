export type PublicContentKind = "product" | "scene" | "video";

export type PublicContent = {
  readonly id: string;
  readonly kind: PublicContentKind;
  readonly aiGenerated?: boolean;
  readonly title: string;
  readonly body: string;
  readonly coverUrl: string | null;
  readonly videoUrl: string | null;
  readonly author: {
    readonly id: string;
    readonly name: string;
    readonly avatarUrl: string | null;
    /** Set when a store presentation identity published this; opens that store's page. */
    readonly storeId?: string | null;
  };
  readonly relatedProductIds: readonly string[];
  readonly publicationVersion: number;
  readonly publishedAt: string;
  readonly recommendation?: { readonly sessionId: string; readonly tracking: boolean };
  readonly metrics: {
    readonly likes: number;
    readonly saves: number | null;
    readonly comments: number;
    readonly shares: number;
  };
  readonly viewer: {
    readonly liked: boolean;
    readonly saved: boolean;
    readonly followingAuthor: boolean;
  };
};

export type PublicContentFeedPage = {
  readonly items: readonly PublicContent[];
  readonly nextCursor: string | null;
};

export type PublicContentCommentState = "active" | "reviewing" | "hidden" | "deleted";

export type PublicContentComment = {
  readonly id: string;
  readonly creationId: string;
  readonly parentId: string | null;
  readonly author: {
    readonly id: string;
    readonly name: string;
    readonly avatarUrl: string | null;
  };
  readonly body: string;
  readonly moderationStatus: string;
  readonly presentationState: PublicContentCommentState;
  readonly viewerCanDelete: boolean;
  readonly createdAt: string;
};

export type PublicContentCommentPage = {
  readonly items: readonly PublicContentComment[];
  readonly nextCursor: string | null;
};

export type PublicContentMutationReceipt<T> = {
  readonly value: T;
  readonly idempotencyKey: string;
  readonly replayed: boolean;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type PublicContentAuthorityScope = "content-detail" | "content-comments" | "content-saves";

export type PublicContentAuthorityRead<T> = {
  readonly value: T;
  readonly scope: PublicContentAuthorityScope;
  readonly clientRequestId: string;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type PublicContentAuthorityEvidence = Omit<PublicContentAuthorityRead<unknown>, "value"> & {
  readonly page?: number;
};

export type PublicContentPresentationScope =
  | "public-content-feed-recommend"
  | "public-content-feed-following"
  | "public-content-detail"
  | "public-content-comments";

export type PublicContentPresentationRead<T> = {
  readonly value: T;
  readonly auth: "optional";
  readonly scope: PublicContentPresentationScope;
  readonly clientRequestId: string;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type PublicContentPresentationEvidence = Omit<PublicContentPresentationRead<unknown>, "value">;
