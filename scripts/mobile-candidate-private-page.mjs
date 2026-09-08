import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { JSDOM } from "jsdom";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const base = "/api/admin/ai-private-recovery";
let running = false;
const fail = code => { throw Error(`PRIVATE_PAGE_${code}`); };

/** Only relative typed-client recovery routes may reach the caller-owned TLS transport. */
export function createPrivatePageFetch({ fetch: ownedFetch, origin, accessToken }) {
  let address;
  try { address = new URL(origin); } catch { fail("ORIGIN_INVALID"); }
  if (address.protocol !== "https:" || address.origin !== origin || address.username || address.password || typeof ownedFetch !== "function"
    || typeof accessToken !== "string" || !accessToken || /\s/u.test(accessToken)) fail("INPUT_INVALID");
  return async (input, init = {}) => {
    if (typeof input !== "string" || !input.startsWith(base)) fail("NETWORK_BOUNDARY");
    const parsed = new URL(input, origin), suffix = parsed.pathname.slice(base.length), method = init.method ?? "GET";
    const detail = /^\/[0-9a-f-]+(?:\/reviews)?$/u.test(suffix) && uuid.test(suffix.split("/")[1]);
    if (parsed.origin !== origin || parsed.hash || parsed.username || parsed.password || input !== parsed.pathname + parsed.search
      || !(suffix === "" || suffix === "/ownership-blocks" || detail)
      || !["GET", "POST"].includes(method) || (method === "POST") !== suffix.endsWith("/reviews")) fail("NETWORK_BOUNDARY");
    const headers = new Headers(init.headers);
    if (headers.get("authorization") !== `Bearer ${accessToken}` || headers.has("x-zdy-presentation-demo")) fail("AUTH_BOUNDARY");
    try {
      const result = await ownedFetch(`${origin}/mobile-candidate/app-api${input}`, { ...init, headers, redirect: "error", credentials: "omit" });
      if (result.status >= 300 && result.status < 400 || result.redirected) fail("REDIRECT_REJECTED");
      return result;
    } catch { fail("TRANSPORT_FAILED"); }
  };
}

/** Headless ReactDOM interaction, not browser visual/native acceptance. All credentials remain in RAM.
 * revokeAndReadAccount({generationId,note}) must verify the saved PG note, revoke DB admin,
 * then read/synchronize real /account and return three booleans:
 * {reviewPersisted:true, adminRevoked:true, accountSynchronized:true}.
 * Run serially in a dedicated extraChecks process: globals are temporarily installed and restored.
 */
export async function verifyPrivateRecoveryPage(options) {
  if (running) fail("CONCURRENT_RUN");
  const { origin, accessToken, adminId, generationId, legacyIds, revokeAndReadAccount } = options;
  const transport = createPrivatePageFetch(options);
  if (!uuid.test(adminId) || !uuid.test(generationId) || typeof revokeAndReadAccount !== "function"
    || (legacyIds !== undefined && (!Array.isArray(legacyIds) || legacyIds.length !== 26 || new Set(legacyIds).size !== 26 || legacyIds.some(id => !uuid.test(id))))) fail("INPUT_INVALID");
  running = true;
  const prior = new Map(); let dom, vite, root, act, active = true;
  const install = (name, value) => { prior.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, writable: true, value }); };
  let stage = "SETUP";
  try {
    dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: `${origin}/mobile-candidate/`, pretendToBeVisual: true });
    for (const name of ["window", "document", "navigator", "location", "HTMLElement", "HTMLTextAreaElement", "Node", "Event", "MouseEvent"]) install(name, dom.window[name]);
    install("fetch", transport); install("IS_REACT_ACT_ENVIRONMENT", true);
    const React = await import("react"); act = React.act;
    const { createRoot } = await import("react-dom/client");
    vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), configFile: false, envFile: false, logLevel: "silent",
      appType: "custom", server: { middlewareMode: true, watch: null }, esbuild: { jsx: "automatic" },
      optimizeDeps: { noDiscovery: true, include: [] },
      define: { "import.meta.env.VITE_API_BASE_URL": '""', "import.meta.env.VITE_APP_RUNTIME_MODE": '"production"',
        "import.meta.env.VITE_CLIENT_TELEMETRY_ENABLED": '"false"', "import.meta.env.VITE_OIDC_URL": '""' } });
    const { PrivateRecoveryPage } = await vite.ssrLoadModule("/src/app/features/admin/PrivateRecoveryPanel.tsx");
    const { createPrivateRecoveryApi } = await vite.ssrLoadModule("/src/app/features/admin/privateRecoveryApi.ts");
    const api = createPrivateRecoveryApi({ accessToken, isCurrent: () => active }, adminId);
    const container = dom.window.document.getElementById("root");
    root = createRoot(container);
    await act(async () => root.render(React.createElement(PrivateRecoveryPage, { api })));
    const wait = async predicate => {
      const until = Date.now() + 12000;
      while (!predicate()) { if (Date.now() > until) fail("WAIT_TIMEOUT"); await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); }); }
    };
    const button = label => [...container.querySelectorAll("button")].find(el => el.getAttribute("aria-label") === label || el.textContent === label);
    const click = async label => { await wait(() => button(label) && !button(label).disabled); await act(async () => button(label).click()); };
    const ownershipItems = () => [...container.querySelectorAll('section[aria-labelledby="private-ownership-title"] li')];
    stage = "OWNERSHIP";
    await wait(() => ownershipItems().length === 20);
    const seen = ownershipItems().map(el => el.textContent);
    await click("归属记录下一页");
    await wait(() => ownershipItems().length === 6);
    seen.push(...ownershipItems().map(el => el.textContent));
    if (!button("归属记录下一页")?.disabled || (legacyIds && !legacyIds.every(id => seen.filter(text => text.includes(id)).length === 1))) fail("OWNERSHIP_MISMATCH");
    stage = "REVIEW";
    await click(`查看任务 ${generationId}`);
    await wait(() => container.querySelector("textarea") && !container.querySelector("textarea").disabled);
    const note = "候选页面联合演练：已核对原任务，等待人工后续处理。";
    await act(async () => {
      const textarea = container.querySelector("textarea");
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(textarea, note);
      textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await click("保存复核记录");
    await wait(() => container.querySelector('[role="status"]')?.textContent.includes("复核记录已保存")
      && container.querySelector('section[aria-label="最近复核记录"]')?.textContent.includes(note));
    stage = "ACCOUNT_SYNC";
    const account = await revokeAndReadAccount({ generationId, note });
    if (account?.reviewPersisted !== true || account?.adminRevoked !== true || account?.accountSynchronized !== true) fail("ACCOUNT_EVIDENCE_REQUIRED");
    stage = "REVOKED_PAGE";
    await click("刷新至首页");
    await wait(() => container.querySelector('[role="alert"]')?.textContent === "管理员身份或双重验证已失效，请重新登录。");
    if (container.querySelector("li, textarea, dl, form") || [generationId, adminId, note, ...(legacyIds ?? [])].some(text => container.textContent.includes(text))) fail("SENSITIVE_CONTENT_RETAINED");
    return Object.freeze({ headlessReactDom: true, ownershipFirstCount: 20, ownershipSecondCount: 6, ownershipTotal: 26,
      reviewSavedAndRead: true, reviewPersisted: true, accountSynchronized: true, revokedPageDenied: true, sensitiveContentCleared: true });
  } catch { throw Error(`PRIVATE_PAGE_${stage}_FAILED`); }
  finally {
    active = false;
    try { if (root) await act(async () => root.unmount()); }
    finally { try { await vite?.close(); } finally { dom?.window.close(); for (const [name, descriptor] of prior) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; } running = false; } }
  }
}
