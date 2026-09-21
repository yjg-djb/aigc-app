/** Private maintenance API adapter. The host supplies authenticated loopback
 * transport and verifies its lease, stopped runtime and private-server binding.
 * Snapshots can contain client secrets: keep in memory or an encrypted baseline.
 * No CLI, credentials, retries, administrator creation or implicit permission.
 */
const realm = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
const realms = [realm, "master", "ido-store", "ido-platform"];
const body = { ssoSessionIdleTimeout: 2592000, ssoSessionMaxLifespan: 7776000 };
const pageSize = 100, clientLimit = 2000, byteLimit = 8 * 1024 * 1024;
const fail = () => { throw Error("SESSION_POLICY_PRIVATE_API_REFUSED"); };
const ensure = value => { if (value !== true) fail(); };
const object = value => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  ensure(object(value));
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
const id = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(value);

export function createConsumerSessionPolicyClient({ request, assertMaintenance }) {
  ensure(typeof request === "function" && typeof assertMaintenance === "function");
  let attempted = false;
  async function call(path, method = "GET", data) {
    try {
      ensure(await assertMaintenance());
      const response = await request(path, method, data);
      ensure(await assertMaintenance());
      return response;
    } catch { return fail(); } // Never surface upstream response bodies/tokens.
  }
  async function capture() {
    let bytes = 0;
    async function get(path) {
      const response = await call(path);
      ensure(response?.status === 200);
      const encoded = canonical(response.value);
      bytes += Buffer.byteLength(encoded);
      ensure(bytes <= byteLimit);
      return structuredClone(response.value);
    }
    const result = [];
    for (const name of realms) {
      const root = `/admin/realms/${name}`, representation = await get(root);
      ensure(object(representation) && representation.realm === name && id(representation.id));
      const clients = [], ids = new Set(), names = new Set();
      let first = 0;
      while (true) {
        const page = await get(`${root}/clients?first=${first}&max=${pageSize}`);
        ensure(Array.isArray(page) && page.length <= pageSize && first + page.length <= clientLimit);
        if (page.length === 0) break;
        for (const brief of page) {
          ensure(object(brief) && id(brief.id) && typeof brief.clientId === "string" && brief.clientId.length > 0
            && !ids.has(brief.id) && !names.has(brief.clientId));
          ids.add(brief.id); names.add(brief.clientId);
          // Explicit individual reads avoid assuming list representations are full.
          const full = await get(`${root}/clients/${brief.id}`);
          ensure(object(full) && full.id === brief.id && full.clientId === brief.clientId);
          clients.push(full);
        }
        // Continue even after a short page; a server may impose a smaller cap.
        first += page.length;
      }
      clients.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      result.push({ realm: representation, clients });
    }
    return result;
  }
  return Object.freeze({
    async readPolicySnapshot() {
      try {
        const first = await capture(), second = await capture();
        ensure(canonical(first) === canonical(second));
        return second;
      } catch { return fail(); }
    },
    async applyPolicy(plan) {
      try {
        ensure(!attempted && object(plan) && canonical(plan) === canonical({ method: "PUT", path: `/admin/realms/${realm}`, body }));
        // Consume this instance before dispatch, including lost/failed responses.
        attempted = true;
        const response = await call(plan.path, "PUT", { ...body });
        ensure(response?.status === 204);
        // Acknowledgement only. Caller must use the existing exact readback guard.
      } catch { return fail(); }
    },
  });
}
