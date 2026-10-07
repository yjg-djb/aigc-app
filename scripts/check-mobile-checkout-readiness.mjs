import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readPublicHttps } from "./mobile-candidate-preflight.ts";

const fullSha = /^[a-f0-9]{40}$/u;
const supportsCheckout = value => value?.contract === "commerce-checkout-v2" && value.direct === true && value.cart === true && value.submissionIntents === true;
/** Public reads only; no login, cart writes, order creation or wallet actions. */
export function assessCheckoutDeployment(health, readiness) {
  const blockers = [];
  if (health?.status !== 200 || readiness?.status !== 200 || health?.body?.ok !== true || readiness?.body?.ok !== true || readiness?.body?.status !== "ready") blockers.push("CHECKOUT_SERVICE_NOT_READY");
  if (!fullSha.test(health?.body?.releaseSha ?? "") || health.body.releaseSha !== readiness?.body?.releaseSha) blockers.push("CHECKOUT_RELEASE_MISMATCH");
  if (!supportsCheckout(health?.body?.checkout) || !supportsCheckout(readiness?.body?.checkout)) blockers.push("CHECKOUT_DIRECT_CONTRACT_UNAVAILABLE");
  return { status: blockers.length ? "blocked" : "passed", blockers, releaseSha: health?.body?.releaseSha ?? null,
    contract: supportsCheckout(health?.body?.checkout) ? health.body.checkout.contract : null, authenticatedCheckoutVerified: false, paymentVerified: false };
}
export async function checkMobileCheckoutReadiness(read = readPublicHttps) {
  const config = JSON.parse(readFileSync(new URL("../config/mobile-staging-candidate.json", import.meta.url), "utf8"));
  const base = config.apiBaseUrl;
  if (base !== "https://staging.fcztcx.com/mobile-candidate/app-api") throw Error("CHECKOUT_TARGET_CHANGED");
  const responses = await Promise.all([read(base + "/api/health"), read(base + "/api/health/ready")]);
  return { ...assessCheckoutDeployment(...responses), checkedAt: new Date().toISOString(), apiBaseUrl: base, readOnly: true };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { if (process.argv.length !== 2) throw Error("NO_ARGUMENTS_EXPECTED"); const report = await checkMobileCheckoutReadiness(); console.log(JSON.stringify(report, null, 2)); process.exitCode = report.status === "passed" ? 0 : 2; }
  catch (error) { console.error(JSON.stringify({ status: "blocked", code: error?.code ?? "CHECKOUT_PUBLIC_READ_FAILED", readOnly: true })); process.exitCode = 1; }
}
