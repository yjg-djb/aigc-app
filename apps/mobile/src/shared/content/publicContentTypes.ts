export type PublicContentKind = "product" | "scene" | "video";

export type PublicContent = {
  readonly id: string;
  readonly kind: PublicContentKind;
  readonly title: string;
  readonly body: string;
  readonly coverUrl: string | null;
  readonly videoUrl: string | null;
  readonly author: {
    readonly id: string;
    readonly name: string;
    readonly avatarUrl: string | null;
  };
  readonly relatedProductIds: readonly string[];
  readonly publicationVersion: number;
  readonly publishedAt: string;
  readonly metrics: {
    readonly likes: number;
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
