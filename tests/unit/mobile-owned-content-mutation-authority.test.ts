import { describe, expect, it } from "vitest";

import { MobileApiError } from "../../apps/mobile/src/platform/network/apiError.ts";
import { classifyContentMutationFailure } from "../../apps/mobile/src/shared/content/contentMutationState.ts";
import {
  assertOwnedContentMutationAuthority,
  assertOwnedContentMutationReceipt,
} from "../../apps/mobile/src/shared/content/ownedContentMutationAuthority.ts";
import type { OwnedContentPublication } from "../../apps/mobile/src/shared/content/ownedContentTypes.ts";

const createdAt = "2026-09-04T02:00:00.000Z";
const updatedAt = "2026-09-04T02:01:00.000Z";
const publicationId = "50000000-0000-4000-8000-000000000001";
const base: OwnedContentPublication = {
  id: publicationId,
  title: "雪场落日",
  body: "克制的冬日设计",
  kind: "product",
  creationStatus: "published",
  publicationStatus: "published",
  moderationStatus: "active",
  visibility: "public",
  publicationVersion: 2,
  policyDecision: "allow",
  reviewNote: null,
  coverAssetRef: null,
  videoAssetRef: null,
  relatedProductIds: [],
  publishedAt: updatedAt,
  createdAt,
  updatedAt,
};

function captureCode(action: () => void): string {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(MobileApiError);
    return (error as MobileApiError).code;
  }
  throw new Error("expected a mobile protocol error");
}

describe("owned content mutation authority", () => {
  it("binds a normalized draft receipt to its private initial state", () => {
    const draft = {
      ...base,
      title: "草稿标题",
      body: "草稿说明",
      kind: "design" as const,
      creationStatus: "draft",
      publicationStatus: "draft" as const,
      visibility: "private" as const,
      publicationVersion: 0,
      publishedAt: null,
      updatedAt: createdAt,
    };
    expect(() => assertOwnedContentMutationReceipt({ operation: "content-draft-create", input: { title: "  草稿标题  ", body: " 草稿说明 " } }, draft)).not.toThrow();
    expect(captureCode(() => assertOwnedContentMutationReceipt({ operation: "content-draft-create", input: { title: "草稿标题", body: "草稿说明" } }, { ...draft, publicationVersion: 1, publicationStatus: "published" }))).toBe("OWNED_CONTENT_RECEIPT_SUPERSEDED");
  });

  it("binds publish and withdraw receipts to exact intent versions and state", () => {
    const publishCommand = { operation: "content-publication-publish" as const, input: { creationId: publicationId, expectedVersion: 1, kind: "product" as const, title: " 雪场落日 ", body: "克制的冬日设计" } };
    expect(() => assertOwnedContentMutationReceipt(publishCommand, base)).not.toThrow();
    expect(captureCode(() => assertOwnedContentMutationReceipt(publishCommand, { ...base, title: "错误标题" }))).toBe("OWNED_CONTENT_RECEIPT_MISMATCH");
    expect(captureCode(() => assertOwnedContentMutationReceipt(publishCommand, { ...base, publicationVersion: 3, publicationStatus: "deleted", visibility: "private", publishedAt: null }))).toBe("OWNED_CONTENT_RECEIPT_SUPERSEDED");

    const withdrawn = { ...base, publicationStatus: "deleted" as const, visibility: "private" as const, publishedAt: null };
    expect(() => assertOwnedContentMutationReceipt({ operation: "content-publication-withdraw", input: { creationId: publicationId, expectedVersion: 1, reason: "内容需要调整" } }, withdrawn)).not.toThrow();
  });

  it("separates advanced, stale, and same-version contradictory authority", () => {
    expect(() => assertOwnedContentMutationAuthority(base, { ...base })).not.toThrow();
    expect(captureCode(() => assertOwnedContentMutationAuthority(base, { ...base, publicationVersion: 3, updatedAt: "2026-09-04T02:02:00.000Z" }))).toBe("OWNED_CONTENT_AUTHORITY_ADVANCED");
    expect(captureCode(() => assertOwnedContentMutationAuthority(base, { ...base, publicationVersion: 1, updatedAt: "2026-09-04T02:00:30.000Z" }))).toBe("OWNED_CONTENT_AUTHORITY_STALE");
    expect(captureCode(() => assertOwnedContentMutationAuthority(base, { ...base, title: "同版本矛盾标题" }))).toBe("OWNED_CONTENT_AUTHORITY_INCONSISTENT");
  });

  it("refreshes superseded/advanced evidence but retains same-key stale recovery", () => {
    for (const code of ["OWNED_CONTENT_RECEIPT_SUPERSEDED", "OWNED_CONTENT_AUTHORITY_ADVANCED"]) {
      expect(classifyContentMutationFailure(new MobileApiError({ kind: "protocol", code, message: "advanced" }))).toMatchObject({ kind: "conflict", retryPolicy: "refresh" });
    }
    expect(classifyContentMutationFailure(new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_AUTHORITY_STALE", message: "stale" }))).toMatchObject({ kind: "error", retryPolicy: "same-key" });
  });
});
