import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createServer } from "node:http";

/** Synthetic JWT issuer for owned loopback contracts, not a browser login or OIDC grant server. */
export async function startLocalCandidateIdentity() {
  const namespace = `ido-candidate-${randomUUID().replaceAll("-", "")}`;
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = randomUUID(), audience = namespace;
  const jwks = JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig", key_ops: ["verify"] }] });
  let stopped = false, keyReads = 0;
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" || req.url !== `/${namespace}/.well-known/jwks.json`) { res.writeHead(404).end(); return; }
    keyReads += 1; res.setHeader("Content-Type", "application/json"); res.writeHead(200).end(jwks);
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("LOCAL_IDENTITY_LISTENER_INVALID");
  const issuer = `http://127.0.0.1:${address.port}/${namespace}`;
  return {
    configuration: { issuer, audience },
    keyReads: () => keyReads,
    // In-memory fixture issuance only: no credential/key/token endpoint or persistence.
    issue(subject: string, overrides: { issuer?: string; audience?: string; expiresAt?: number } = {}) {
      if (stopped || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(subject)) throw Error("LOCAL_IDENTITY_ISSUANCE_INVALID");
      const now = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: "RS256", kid, typ: "JWT" })).toString("base64url");
      const claims = Buffer.from(JSON.stringify({ sub: subject, iss: overrides.issuer ?? issuer, aud: overrides.audience ?? audience,
        iat: now, exp: overrides.expiresAt ?? now + 300, name: "合成消费者", email: `${subject}@example.test`, aal: "aal1" })).toString("base64url");
      const payload = `${header}.${claims}`;
      return `${payload}.${sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url")}`;
    },
    async stop() {
      if (stopped) return;
      await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
      stopped = true;
    },
    isStopped: () => stopped,
  };
}
