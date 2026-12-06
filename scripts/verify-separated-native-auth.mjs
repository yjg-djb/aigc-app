import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";

// Called only by the disposable Keycloak harness. The existing test realm issues all tokens.
export async function verifySeparatedLogin({ root, network, keycloakContainer, realmName, secrets, label, run }) {
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) throw Error("LOCAL_DOCKER_REQUIRED");
  const docker = args => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore","pipe","pipe"] }).trim();
  const endpoint = docker(["context","inspect","--format","{{.Endpoints.docker.Host}}"]);
  assert.ok(endpoint.startsWith("npipe:////./pipe/") || endpoint.startsWith("unix:///"));
  assert.equal(network, "ido-native-setup-" + run);
  assert.equal(label, "io.ido.keycloak-native-setup-test=" + run);
  assert.equal(keycloakContainer, "ido-native-setup-kc-" + run);
  assert.equal(docker(["inspect","--format",'{{index .Config.Labels "io.ido.keycloak-native-setup-test"}}',keycloakContainer]),run);
  assert.match(realmName, /^ido-candidate-[0-9a-f]{32}$/u);
  const databaseHost = "ido-synthetic-business-" + run;
  const password = randomBytes(32).toString("hex");
  const ownerEnv = {...process.env, POSTGRES_PASSWORD: password};
  execFileSync("docker", ["run","-d","--pull=never","--name",databaseHost,"--label",label,"--network",network,
    "--env","POSTGRES_PASSWORD","--env","POSTGRES_DB=isolated_login","pgvector/pgvector:pg16"],
    {env:ownerEnv,stdio:"pipe"});
  for (let attempt = 0; attempt < 60; attempt++) {
    try { docker(["exec",databaseHost,"pg_isready","-q","-U","postgres","-d","isolated_login"]); break; }
    catch { if (attempt === 59) throw Error("SYNTHETIC_DATABASE_START_TIMEOUT"); }
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  const source = name => ["--mount", "type=bind,source=" + path.join(root, name) + ",target=/app/" + name + ",readonly"];
  // The checked local dependency image supplies Linux node_modules. Only project sources below are mounted.
  const result = execFileSync("docker", ["run","--rm","-i","--pull=never","--name","ido-isolated-native-check-"+run,
    "--label",label,"--network","container:"+keycloakContainer,"--read-only","--cap-drop=ALL","--security-opt=no-new-privileges",
    "--tmpfs","/tmp:rw,nosuid,nodev,size=64m,mode=1777","--memory","640m","--pids-limit","100",
    ...["server","shared","ido-ai-engine/backend/migrations","ops/mobile-candidate","scripts/verify-separated-native-runtime.mjs"].flatMap(source),
    "--entrypoint","node","sha256:d4df9fab3e00817359dedaf863ae78c11995a3076e7fbc442c44cdb15f3e69c8",
    "/app/scripts/verify-separated-native-runtime.mjs"], {
      input:JSON.stringify({databaseHost,password,realmName,secrets}),encoding:"utf8",timeout:240000,maxBuffer:65536,
      stdio:["pipe","pipe","pipe"],
    });
  const receipt = JSON.parse(result.trim().split("\n").at(-1));
  assert.equal(receipt.status,"verified");
  assert.ok(receipt.checks.length >= 8);
  console.log(JSON.stringify(receipt));
}
