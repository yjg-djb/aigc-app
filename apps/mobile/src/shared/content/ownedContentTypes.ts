export type OwnedContentKind = "design" | "product" | "scene" | "video";

export type OwnedPublicationStatus = "draft" | "pending_review" | "published" | "rejected" | "deleted";

export type OwnedContentPublication = {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly kind: OwnedContentKind;
  readonly creationStatus: string;
  readonly publicationStatus: OwnedPublicationStatus;
  readonly moderationStatus: "active" | "reviewing" | "hidden";
  readonly visibility: "private" | "public";
  readonly publicationVersion: number;
  readonly policyDecision: "allow" | "review" | "block";
  readonly reviewNote: string | null;
  readonly coverAssetRef: string | null;
  readonly videoAssetRef: string | null;
  readonly relatedProductIds: readonly string[];
  readonly publishedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type OwnedContentPublicationPage = {
  readonly items: readonly OwnedContentPublication[];
  readonly nextCursor: string | null;
};

export type OwnedContentMutationReceipt = {
  readonly publication: OwnedContentPublication;
  readonly idempotencyKey: string;
  readonly replayed: boolean;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type OwnedContentAuthorityRead<T> = {
  readonly value: T;
  readonly clientRequestId: string;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type CreateOwnedDraftInput = {
  readonly materialIds?: readonly string[];
  readonly title: string;
  readonly body: string;
};

export type UpdateOwnedDraftInput = {
  readonly creationId: string;
  readonly expectedVersion: number;
  readonly title: string;
  readonly body: string;
  readonly relatedProductIds?: readonly string[];
};

export type PublishOwnedContentInput = {
  readonly creationId: string;
  readonly expectedVersion: number;
  readonly kind: Exclude<OwnedContentKind, "design">;
  readonly title: string;
  readonly body: string;
  /** Products shown with the work, at most 6, in order. Omitted: the server keeps its default (the work's own product). */
  readonly relatedProductIds?: readonly string[];
};

export type WithdrawOwnedContentInput = {
  readonly creationId: string;
  readonly expectedVersion: number;
  readonly reason: string;
};
