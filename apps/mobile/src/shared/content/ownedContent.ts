import { mobileApi } from "../api/mobileApi.ts";
import { createOwnedContentRepository } from "./ownedContentRepository.ts";

export const ownedContent = createOwnedContentRepository(mobileApi);
