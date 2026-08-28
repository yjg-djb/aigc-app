import assert from "node:assert/strict";

import {
  MOBILE_EXPECTED_API_CONTRACT_VERSION,
  assessRuntimeReadiness,
  decodeRuntimeDependency,
  decodeRuntimeHealth,
} from "../src/shared/api/runtimeReadinessRepository.ts";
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
  const url = new URL(assetUrl);
  assert.equal(url.protocol, "https:", `Public asset must use HTTPS: ${assetUrl}`);
  assert.equal(url.username, "", `Public asset must not contain credentials: ${assetUrl}`);
  assert.equal(url.password, "", `Public asset must not contain credentials: ${assetUrl}`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { redirect: "follow", signal: controller.signal });
    assert.equal(response.status, 200, `Public asset returned HTTP ${response.status}: ${assetUrl}`);
    assert.match(response.headers.get("content-type") ?? "", /^image\//u, `Public asset is not an image: ${assetUrl}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function verify() {
  const [healthResponse, readinessResponse, marketResponse, productsResponse, searchResponse, contentFeedResponse, protectedResponse] = await Promise.all([
    request("/api/health"),
    request("/api/health/ready"),
    request("/api/market/experience?limit=40"),
    request("/api/products?limit=20"),
    request(`/api/search?q=${encodeURIComponent("滑雪服")}&type=all&limit=20`),
    request("/api/content/feed?feed=recommend&limit=10"),
    request("/api/account"),
  ]);

  assert.equal(healthResponse.status, 200, `/api/health returned HTTP ${healthResponse.status}.`);
  assert.equal(readinessResponse.status, 200, `/api/health/ready returned HTTP ${readinessResponse.status}.`);
  assert.equal(marketResponse.status, 200, `/api/market/experience returned HTTP ${marketResponse.status}.`);
  assert.equal(productsResponse.status, 200, `/api/products returned HTTP ${productsResponse.status}.`);
  assert.equal(searchResponse.status, 200, `/api/search returned HTTP ${searchResponse.status}.`);
  assert.equal(contentFeedResponse.status, 200, `/api/content/feed returned HTTP ${contentFeedResponse.status}.`);

  const [healthPayload, readinessPayload, marketPayload, productsPayload, searchPayload, contentFeedPayload] = await Promise.all([
    healthResponse.json(),
    readinessResponse.json(),
    marketResponse.json(),
    productsResponse.json(),
    searchResponse.json(),
    contentFeedResponse.json(),
  ]);

  const health = decodeRuntimeHealth(healthPayload);
  const readiness = decodeRuntimeDependency(readinessPayload);
  const market = decodePublicMarketExperience(marketPayload);
  const products = decodePublicProductList(productsPayload);
  const search = decodePublicSearchPage(searchPayload);
  const contentFeed = decodePublicContentFeed(contentFeedPayload);
  const assessment = assessRuntimeReadiness({ health, readiness }, "public-read");

  assert.equal(
    health.apiContractVersion,
    MOBILE_EXPECTED_API_CONTRACT_VERSION,
    "App staging API contract does not match the mobile client.",
  );
  if (assessment.status === "blocked") {
    const codes = assessment.blockers.map((blocker) => blocker.code).join(", ");
    throw new Error(`App staging public-read gate is blocked: ${codes}.`);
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
  await Promise.all(assetUrls.map(verifyPublicAsset));

  console.log(JSON.stringify({
    status: "verified",
    baseUrl: baseUrl.href.replace(/\/$/u, ""),
    apiContractVersion: health.apiContractVersion,
    releaseSha: health.releaseSha,
    runtimeMode: health.runtimeMode,
    schemaCompatible: readiness.schemaCompatible,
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
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
