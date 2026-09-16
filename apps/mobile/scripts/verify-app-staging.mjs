import assert from "node:assert/strict";
import { formatStagingVerificationError } from "./staging-verification-error.ts";

import {
  assessRuntimeReadiness,
  createRuntimeReadinessRepository,
} from "../src/shared/api/runtimeReadinessRepository.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { normalizePublicAssetUrl } from "../src/shared/api/publicAssetUrl.ts";
import {
  decodePublicMarketExperience,
  decodePublicProductDetail,
  decodePublicProductList,
  decodePublicSearchPage,
} from "../src/shared/catalog/publicCatalogDecoder.ts";
import { decodePublicContentFeed } from "../src/shared/content/publicContentDecoder.ts";

const timeoutMs = 12_000;
const input = process.argv[2] ?? process.env.IDO_APP_STAGING_BASE_URL;

assert.ok(input, "Provide the App staging API base URL as the first argument or IDO_APP_STAGING_BASE_URL.");

const baseUrl = new URL(input);
assert.equal(baseUrl.protocol, "https:", "App staging verification requires HTTPS.");
assert.equal(baseUrl.username, "", "App staging URL must not contain credentials.");
assert.equal(baseUrl.password, "", "App staging URL must not contain credentials.");
baseUrl.pathname = baseUrl.pathname.replace(/\/$/u, "");
baseUrl.search = "";
baseUrl.hash = "";

function endpoint(pathname) {
  return new URL(`${baseUrl.pathname}${pathname}`, baseUrl);
}

async function request(pathname) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(endpoint(pathname), {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyPublicAsset(assetUrl) {
  const normalized = normalizePublicAssetUrl(assetUrl, baseUrl.origin);
  assert.ok(normalized, "Public asset is rejected by the mobile asset policy.");
  const url = new URL(normalized);
  assert.equal(url.protocol, "https:", `Public asset must use HTTPS: ${assetUrl}`);
  assert.equal(url.username, "", `Public asset must not contain credentials: ${assetUrl}`);
  assert.equal(url.password, "", `Public asset must not contain credentials: ${assetUrl}`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { redirect: "follow", signal: controller.signal });
    assert.equal(response.status, 200, `Public asset returned HTTP ${response.status}: ${assetUrl}`);
    assert.match(response.headers.get("content-type") ?? "", /^image\//u, `Public asset is not an image: ${assetUrl}`);
    await response.body?.cancel();
  } finally {
    clearTimeout(timeout);
  }
}

async function verify() {
  const runtimeRepository = createRuntimeReadinessRepository(createMobileApiClient({
    configuration: { status: "configured", baseUrl: baseUrl.href.replace(/\/$/u, ""), timeoutMs },
    metadata: { platform: "unknown", version: "read-only-staging-verifier" },
    fetchImplementation: (input, options) => fetch(input, { ...options, redirect: "error" }),
  }));
  const [snapshots, marketResponse, productsResponse, searchResponse, contentFeedResponse, protectedResponse] = await Promise.all([
    runtimeRepository.getSnapshots(),
    request("/api/market/experience?limit=40"),
    request("/api/products?limit=20"),
    request(`/api/search?q=${encodeURIComponent("滑雪服")}&type=all&limit=20`),
    request("/api/content/feed?feed=recommend&limit=10"),
    request("/api/account"),
  ]);

  assert.equal(marketResponse.status, 200, `/api/market/experience returned HTTP ${marketResponse.status}.`);
  assert.equal(productsResponse.status, 200, `/api/products returned HTTP ${productsResponse.status}.`);
  assert.equal(searchResponse.status, 200, `/api/search returned HTTP ${searchResponse.status}.`);
  assert.equal(contentFeedResponse.status, 200, `/api/content/feed returned HTTP ${contentFeedResponse.status}.`);

  const [marketPayload, productsPayload, searchPayload, contentFeedPayload] = await Promise.all([
    marketResponse.json(),
    productsResponse.json(),
    searchResponse.json(),
    contentFeedResponse.json(),
  ]);

  const { health, readiness, evidence } = snapshots;
  const market = decodePublicMarketExperience(marketPayload);
  const products = decodePublicProductList(productsPayload);
  const search = decodePublicSearchPage(searchPayload);
  const contentFeed = decodePublicContentFeed(contentFeedPayload);
  const assessment = assessRuntimeReadiness(snapshots, "public-read");

  if (assessment.status === "blocked") {
    const first = assessment.blockers[0];
    const probe = ["SCHEMA_NOT_VERIFIED", "RELEASE_SHA_MISSING", "RUNTIME_NOT_READY"].includes(first.code) ? "readiness" : "health";
    throw new MobileApiError({ kind: "protocol", code: first.code, message: first.message,
      status: 200, traceId: evidence[probe].traceId,
      details: { probe, requestId: evidence[probe].requestId } });
  }
  assert.equal(protectedResponse.status, 401, "Anonymous access to /api/account must return HTTP 401.");
  assert.ok(protectedResponse.headers.get("x-request-id"), "Gateway response is missing X-Request-Id.");

  assert.ok(products.length > 0, "Staging public catalog does not contain any products.");
  assert.ok(market.items.length > 0, "Staging market does not contain any experience items.");
  assert.ok(search.items.length > 0, "Staging public search returned no results for the acceptance query.");
  for (const product of products) {
    assert.ok(product.coverUrl, `Product ${product.id} is missing cover_url.`);
    assert.ok(product.gallery.length > 0, `Product ${product.id} is missing gallery assets.`);
  }
  for (const item of market.items) {
    assert.ok(item.assetUrl, `Market item ${item.id} is missing asset_url.`);
  }

  const detailResponses = await Promise.all(products.map((product) => request(
    `/api/products/${encodeURIComponent(product.id)}/detail?reviewLimit=6`,
  )));
  detailResponses.forEach((response, index) => {
    assert.equal(response.status, 200, `Product detail ${products[index]?.id ?? index} returned HTTP ${response.status}.`);
  });
  const details = await Promise.all(detailResponses.map(async (response) => decodePublicProductDetail(await response.json())));
  const assetUrls = [...new Set([
    ...products.flatMap((product) => [product.coverUrl, ...product.gallery]),
    ...market.items.map((item) => item.assetUrl),
  ].filter((value) => typeof value === "string"))];
  // Only headers are inspected. Bound concurrency and release bodies so large catalogues
  // do not exhaust sockets/bandwidth while the remaining assets wait for a response.
  for (let offset = 0; offset < assetUrls.length; offset += 4) {
    await Promise.all(assetUrls.slice(offset, offset + 4).map(verifyPublicAsset));
  }

  console.log(JSON.stringify({
    status: "verified",
    baseUrl: baseUrl.href.replace(/\/$/u, ""),
    apiContractVersion: health.apiContractVersion,
    releaseSha: health.releaseSha,
    runtimeMode: health.runtimeMode,
    schemaCompatible: readiness.schemaCompatible,
    expectedSchemaVersion: health.expectedSchemaVersion,
    databaseSchemaVersion: readiness.databaseSchemaVersion,
    runtimeProbeEvidence: evidence,
    publicRead: assessment.status,
    anonymousAccountStatus: protectedResponse.status,
    marketVersion: market.version.number,
    marketSource: market.version.source,
    marketItemCount: market.items.length,
    productCount: products.length,
    productDetailCount: details.length,
    searchResultCount: search.items.length,
    publicContentCount: contentFeed.items.length,
    publicContentStatus: contentFeed.items.length ? "ready" : "empty",
    verifiedAssetCount: assetUrls.length,
  }, null, 2));
}

try {
  await verify();
} catch (error) {
  console.error(JSON.stringify(formatStagingVerificationError(error)));
  process.exitCode = 1;
}
