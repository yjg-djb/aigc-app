import { MobileApiError } from "../../platform/network/apiError";
import { normalizePublicAssetUrl } from "../api/publicAssetUrl";
import type { OwnedContentPublication } from "./ownedContentTypes";

export function publicOwnedCover(work: OwnedContentPublication): string | null {
  if (work.publicationStatus !== "published" || work.visibility !== "public" || work.moderationStatus !== "active" || work.policyDecision !== "allow") return null;
  if (!work.coverAssetRef || !/^https:\/\//i.test(work.coverAssetRef.trim())) return null;
  try { return normalizePublicAssetUrl(work.coverAssetRef, null); }
  catch (error) {
    if (error instanceof MobileApiError && error.code === "INVALID_PUBLIC_ASSET_URL") return null;
    throw error;
  }
}
