import { beforeEach } from "vitest";
import { clearAgentReads } from "../src/shared/ai/agentReadCache.ts";
import { clearProductPreviews } from "../src/shared/catalog/productPreviews.ts";
import { clearContentPreviews } from "../src/shared/content/contentPreviews.ts";
import { clearSearchHistoryCache } from "../src/features/content/searchHistoryStore.ts";

// The APP keeps short-lived in-memory caches across screens (2026-11-09 loading and rate-limit fixes). Each test is a
// cold start: its own server double must answer, never an answer cached by an earlier test.
beforeEach(() => { clearAgentReads(); clearProductPreviews(); clearContentPreviews(); clearSearchHistoryCache(); });
