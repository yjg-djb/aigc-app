import fs from "node:fs";
import path from "node:path";

import { evaluateUrl, readRouteContract, rootDirectory } from "./route-policy.mjs";

const contract = readRouteContract();
const expectedTabs = [
  ["discover", "首页", "/discover"],
  ["create", "创作", "/create"],
  ["studio", "展示", "/studio"],
  ["market", "市场", "/market"],
  ["profile", "我的", "/profile"],
];

if (JSON.stringify(contract.tabs.map(({ key, label, path: routePath }) => [key, label, routePath])) !== JSON.stringify(expectedTabs)) {
  throw new Error("Five-tab order, labels or paths do not match the approved contract.");
}
if (contract.initialPath !== "/discover") throw new Error("Initial route must be /discover.");

for (const [key] of expectedTabs) {
  const routeFile = path.join(rootDirectory, "app", "(tabs)", `${key}.tsx`);
  if (!fs.existsSync(routeFile)) throw new Error(`Missing tab route file: ${routeFile}`);
}

const validProduct = evaluateUrl("ido-nav-spike:///product/demo-001", contract);
const protectedOrder = evaluateUrl("ido-nav-spike:///orders", contract);
const malicious = evaluateUrl("https://evil.example/orders", contract);
if (!validProduct.allowed || validProduct.requiresAuthentication || validProduct.requiresAuthoritativeRefresh) {
  throw new Error("Public product link policy failed.");
}
if (!protectedOrder.allowed || !protectedOrder.requiresAuthentication || !protectedOrder.requiresAuthoritativeRefresh) {
  throw new Error("Protected order link policy failed.");
}
if (malicious.allowed) throw new Error("Unapproved scheme was accepted.");

console.log("Navigation route contract passed.");
