/** Private maintenance session, not a bootstrap or deployment entrypoint.
 * Host must prove administrator creation ownership, hold the deployment lease,
 * and verify absence using the bound private identity database. No refresh,
 * automatic DELETE retry, public endpoint or implicit maintenance permission.
 */
const target = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
const tokenPath = "/realms/master/protocol/openid-connect/token";
const uuid = v => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(v);
const ensure = v => { if (v !== true) throw Error("SESSION_ADMIN_REFUSED"); };

export function createConsumerSessionAdmin({ runId, secret, transport, assertMaintenance,
  assertOwnedAdministrator, verifyAdministratorAbsent, now = () => performance.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  ensure(typeof runId === "string" && /^[a-f0-9]{24}$/u.test(runId) && Buffer.isBuffer(secret) && secret.length === 32);
  ensure([transport, assertMaintenance, assertOwnedAdministrator, verifyAdministratorAbsent, now, sleep].every(f => typeof f === "function"));
  const adminName = `session-maintenance-${runId}`, ownedSecret = Buffer.from(secret);
  const lookup = `/admin/realms/master/clients?clientId=${adminName}`;
  let token, adminId, expiry, attempted = false, revoking = false, revoked = false;
  async function guard() {
    ensure(await assertMaintenance());
    ensure(await assertOwnedAdministrator(adminName));
  }
  async function send(path, method = "GET", body, bearer = token, form = false) {
    await guard();
    const response = await transport(path, method, body, bearer, form);
    await guard();
    return response;
  }
  function credentials() {
    return { grant_type: "client_credentials", client_id: adminName, client_secret: ownedSecret.toString("hex") };
  }
  async function locate() {
    const response = await send(lookup);
    ensure(response?.status === 200 && Array.isArray(response.value) && response.value.length === 1
      && response.value[0].clientId === adminName && uuid(response.value[0].id));
    return response.value[0].id;
  }
  const receipt = { adminRevoked: false, administratorAbsent: false, newAdminTokensRejected: false,
    oldAdminTokenRejected: false, handoffRequired: true };
  return Object.freeze({
    async authenticate() {
      try {
        ensure(!attempted && !revoking); attempted = true;
        const start = now(); ensure(Number.isFinite(start) && start >= 0);
        const response = await send(tokenPath, "POST", credentials(), null, true);
        ensure(response?.status === 200 && typeof response.value?.access_token === "string"
          && response.value.access_token.length > 0 && response.value.access_token.length < 65536
          && Number.isInteger(response.value.expires_in) && response.value.expires_in > 0 && response.value.expires_in <= 120);
        token = response.value.access_token; expiry = start + response.value.expires_in * 1000;
        adminId = await locate();
        return true;
      } catch { throw Error("SESSION_ADMIN_REFUSED"); }
    },
    async request(path, method = "GET", body) {
      try {
        ensure(typeof token === "string" && !revoking && !revoked && Number.isFinite(now()) && now() < expiry);
        const root = `/admin/realms/${target}`;
        const read = typeof path === "string" && new RegExp(`^/admin/realms/(${target}|master|ido-store|ido-platform)(/clients(\\?first=[0-9]{1,4}&max=100|/[A-Za-z0-9_-]{1,128}))?$`, "u").test(path);
        const write = path === root && body !== null && typeof body === "object"
          && Object.keys(body).sort().join(",") === "ssoSessionIdleTimeout,ssoSessionMaxLifespan"
          && body.ssoSessionIdleTimeout === 2592000 && body.ssoSessionMaxLifespan === 7776000;
        ensure((method === "GET" && read && body === undefined) || (method === "PUT" && write));
        return await send(path, method, body);
      } catch { throw Error("SESSION_ADMIN_REFUSED"); }
    },
    async revoke() {
      if (revoked) return Object.freeze({ ...receipt });
      if (revoking) return Object.freeze({ ...receipt });
      revoking = true;
      try {
        ensure(typeof token === "string" && uuid(adminId));
        ensure(await locate() === adminId);
        const deleted = await send(`/admin/realms/master/clients/${adminId}`, "DELETE");
        ensure(deleted?.status === 204);
        await guard();
        receipt.administratorAbsent = await verifyAdministratorAbsent(adminName, adminId) === true;
        await guard(); ensure(receipt.administratorAbsent);
        const fresh = await send(tokenPath, "POST", credentials(), null, true);
        // A generic 400/401, proxy error or malformed form is not revocation proof.
        receipt.newAdminTokensRejected = [400, 401].includes(fresh?.status) && fresh.value?.error === "invalid_client";
        ensure(receipt.newAdminTokensRejected);
        let old = await send(`/admin/realms/${target}`);
        if (![401, 403].includes(old?.status)) {
          // Wait in bounded slices; never stop checking ownership during expiry.
          const start = now(), deadline = expiry + 2000;
          ensure(Number.isFinite(start) && start >= 0 && deadline - start <= 122000);
          let previous = start;
          for (let i = 0; now() < deadline; i++) {
            ensure(i < 6); await guard();
            await sleep(Math.min(30000, deadline - now()));
            ensure(Number.isFinite(now()) && now() > previous); previous = now();
          }
          old = await send(`/admin/realms/${target}`);
        }
        receipt.oldAdminTokenRejected = [401, 403].includes(old?.status);
        ensure(receipt.oldAdminTokenRejected); revoked = true;
        receipt.adminRevoked = true; receipt.handoffRequired = false;
      } catch { receipt.adminRevoked = false; receipt.handoffRequired = true; }
      finally { token = undefined; ownedSecret.fill(0); }
      return Object.freeze({ ...receipt });
    },
  });
}
