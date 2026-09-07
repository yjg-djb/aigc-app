import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "vite";
import { isolatedProcessEnvironment, localDockerEndpoint, verifiedLoopbackPort } from "./postgres-verification-policy.ts";
import { certificatePair } from "./mobile-candidate-tls-runtime.ts";
import { candidateTlsFetch } from "./mobile-candidate-tls-transport.ts";
import { assertCandidateImageMetadata, CANDIDATE_IMAGE_POLICY } from "./mobile-candidate-image-policy.ts";
import { assertDeploymentContainer, assertDeploymentNetwork, assertDeploymentVolume, createPrivateCandidatePackage,
  deploymentName, deploymentLabels, deploymentImage, DEPLOYMENT_IMAGE, DEPLOYMENT_MEMBERS, DEPLOYMENT_NETWORKS,
  DEPLOYMENT_OWNER, DEPLOYMENT_ROLE, DEPLOYMENT_VOLUMES } from "./mobile-candidate-deployment-policy.ts";
import type { DeploymentExit, DeploymentRole } from "./mobile-candidate-deployment-policy.ts";
import { candidateSecretInput, createHandoffPackage, verifyCandidateHandoff } from "./mobile-candidate-handoff.ts";
import type { CandidateHandoff } from "./mobile-candidate-handoff.ts";

export const deploymentMust = (value: unknown, code: string) => { if (!value) throw Error(code); };
export const sha256 = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");
export async function boundedCandidateCommand(command: string, args: string[], environment: NodeJS.ProcessEnv, input?: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command, args, { env: environment, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = []; let bytes = 0, failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 45000);
    child.once("error", () => { clearTimeout(timer); reject(Error("CANDIDATE_DEPLOYMENT_COMMAND_FAILED")); });
    child.stdout.on("data", (chunk: Buffer) => { bytes += chunk.length;
      if (bytes > 33_554_432) { failed = true; child.kill(); } else chunks.push(chunk); });
    // Docker/Postgres stderr can contain credentials or restored SQL: never report it.
    child.stderr.resume(); child.stdin.once("error", () => { failed = true; child.kill(); });
    child.once("close", code => { clearTimeout(timer);
      if (code === 0 && !failed) resolve(Buffer.concat(chunks)); else reject(Error("CANDIDATE_DEPLOYMENT_COMMAND_FAILED")); });
    child.stdin.end(input);
  });
}
export async function createDeploymentRuntime(root: string, id: string, signal: AbortSignal, handoff?: CandidateHandoff) {
  const env = isolatedProcessEnvironment(process.env);
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(?:programfiles(?:\(x86\))?|programw6432|programdata)$/iu.test(name) && value) env[name] = value;
  }
  const endpoint = localDockerEndpoint(JSON.parse((await boundedCandidateCommand("docker", ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], env)).toString().trim()));
  const docker = async (args: string[], extra: NodeJS.ProcessEnv = {}, input?: Buffer) =>
    (await boundedCandidateCommand("docker", ["--host", endpoint, ...args], { ...env, ...extra }, input)).toString("utf8");
  const binary = (args: string[], input?: Buffer) => boundedCandidateCommand("docker", ["--host", endpoint, ...args], env, input);
  const directory = join(root, ".tmp", "mobile-candidate-deployment", id);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "empty.env"), "", { flag: "wx" });
  const resources: { containers: { id: string; role: string; image: string }[]; networks: string[]; volumes: string[] } = { containers: [], networks: [], volumes: [] };
  const list = async (kind: "container" | "network" | "volume") => (await docker([kind, "ls", ...(kind === "container" ? ["--all", "--no-trunc"] : []),
    "--quiet", "--filter", `label=${DEPLOYMENT_OWNER}=${id}`])).trim().split(/\s+/u).filter(Boolean);
  const inspect = async () => {
    const ids = await list("container");
    const items = ids.length ? JSON.parse(await docker(["container", "inspect", ...ids])) as unknown[] : [];
    return items.map(item => {
      const value = assertDeploymentContainer(item, id);
      if (!resources.containers.some(container => container.id === value.Id)) resources.containers.push({ id: value.Id, role: value.Config.Labels[DEPLOYMENT_ROLE], image: value.Image });
      return value;
    });
  };
  const one = async (role: DeploymentRole) => {
    const items = (await inspect()).filter(item => item.Config.Labels[DEPLOYMENT_ROLE] === role);
    deploymentMust(items.length === 1, "CANDIDATE_DEPLOYMENT_SERVICE_SET_INVALID"); return items[0];
  };
  for (const kind of ["container", "network", "volume"] as const) deploymentMust(!(await list(kind)).length, "CANDIDATE_DEPLOYMENT_RESOURCES_EXIST");
  for (const role of Object.keys(DEPLOYMENT_MEMBERS) as DeploymentRole[]) {
    const [metadata] = JSON.parse(await docker(["image", "inspect", deploymentImage(role)])) as { Id: string }[];
    deploymentMust(metadata.Id === deploymentImage(role), "CANDIDATE_DEPLOYMENT_IMAGE_MISSING");
    if (role === "api") assertCandidateImageMetadata(metadata, DEPLOYMENT_IMAGE);
  }
  let attached: ReturnType<typeof spawn> | undefined, attachmentEnded: Promise<number | null> | undefined;
  let edgeInput: Buffer | undefined;
  const secretChildren = new Map<string, { child: ReturnType<typeof spawn>; ended: Promise<number | null> }>();
  const exits: DeploymentExit[] = [];
  async function stopServices(roles: DeploymentRole[], remove: boolean) {
    for (const role of roles) {
      const item = (await inspect()).find(value => value.Config.Labels[DEPLOYMENT_ROLE] === role);
      if (!item) continue;
      if (item.State.Running) await docker(["container", "stop", "--signal", "SIGTERM", "--time", "10", item.Id]);
      const stopped = await one(role);
      let keycloakGracefulStop = false;
      if (role === "identity" && item.State.Running && Number.isFinite(Date.parse(item.State.StartedAt))) {
        const logs = await docker(["container", "logs", "--since", item.State.StartedAt, "--tail", "80", item.Id]);
        keycloakGracefulStop = /\bKeycloak[^\r\n]{0,160}\bstopped in \d+(?:\.\d+)?s\b/u.test(logs);
      }
      exits.push({ role, code: stopped.State.ExitCode, stopRequested: item.State.Running,
        oomKilled: stopped.State.OOMKilled !== false, daemonError: stopped.State.Error !== "", keycloakGracefulStop });
      deploymentMust(!stopped.State.Running, "CANDIDATE_DEPLOYMENT_STOP_FAILED");
      const attachedSecret = secretChildren.get(item.Id);
      if (attachedSecret) {
        const result = await Promise.race([attachedSecret.ended, new Promise<null>(resolve => { const timer = setTimeout(() => resolve(null), 5000); timer.unref(); })]);
        if (result === null) { attachedSecret.child.kill(); throw Error("CANDIDATE_SECRET_CHILD_EXIT_UNCONFIRMED"); }
        secretChildren.delete(item.Id);
      }
      if (remove) await docker(["container", "rm", stopped.Id]);
    }
  }
  const labelArgs = (role: string) => Object.entries(deploymentLabels(id, role)).flatMap(([key, value]) => ["--label", `${key}=${value}`]);
  return { directory, resources, exits, docker, binary, inspect, one,
    async initialize() {
      for (const role of DEPLOYMENT_NETWORKS) {
        signal.throwIfAborted();
        await docker(["network", "create", "--driver", "bridge", ...(role === "edge" ? [] : ["--internal"]), ...labelArgs(role), deploymentName(id, role)]);
      }
      for (const role of DEPLOYMENT_VOLUMES) await docker(["volume", "create", "--driver", "local", ...labelArgs(role), deploymentName(id, role)]);
    },
    async startEdge(python: string) {
      const bundle = join(handoff?.directory ?? directory, "private-edge.mjs");
      if (handoff) await verifyCandidateHandoff(handoff.directory, handoff.manifestSha256);
      else await build({ root, configFile: false, envFile: false, publicDir: false, logLevel: "silent",
        build: { ssr: join(root, "ops/mobile-candidate/private-edge.ts"), outDir: directory, emptyOutDir: false,
          target: "node24", minify: false, rollupOptions: { output: { entryFileNames: "private-edge.mjs" } } } });
      const pair = await certificatePair(id, python);
      try {
        await docker(["container", "create", "--pull", "never", "--platform", "linux/amd64", "--name", deploymentName(id, "edge"), ...labelArgs("edge"),
          "--network", deploymentName(id, "edge"), "--network", deploymentName(id, "backend"), "--publish", "127.0.0.1::8443", "--interactive",
          "--user", "1000:1000", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "128m", "--pids-limit", "64",
          "--mount", `type=bind,src=${bundle},dst=/private-edge.mjs,readonly`, CANDIDATE_IMAGE_POLICY.baseImageId, "node", "/private-edge.mjs"]);
        const item = await one("edge");
        attached = spawn("docker", ["--host", endpoint, "container", "start", "--attach", "--interactive", item.Id], { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
        let failed = false;
        attachmentEnded = new Promise(resolve => { attached!.once("error", () => { failed = true; resolve(null); }); attached!.once("close", resolve); });
        attached.stdout?.resume(); attached.stderr?.resume(); attached.stdin?.once("error", () => { failed = true; });
        let port: number | undefined;
        const until = Date.now() + 15000;
        while (!failed && Date.now() < until) {
          signal.throwIfAborted();
          const current = await one("edge");
          if (current.State.Running && current.NetworkSettings.Ports["8443/tcp"]) { port = verifiedLoopbackPort(current.NetworkSettings.Ports["8443/tcp"]); break; }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        deploymentMust(port && !failed, "CANDIDATE_DEPLOYMENT_EDGE_START_FAILED");
        const origin = `https://127.0.0.1:${port}`;
        edgeInput = Buffer.from(JSON.stringify({ id, origin, certificate: pair.certificate, key: pair.key.toString("utf8") }));
        attached.stdin!.end(edgeInput, () => { edgeInput?.fill(0); edgeInput = undefined; });
        const request = candidateTlsFetch(origin, pair.certificate);
        const edge = { id, origin, certificate: pair.certificate, fetch: request, evidence: {
          certificateFingerprint256: pair.fingerprint256, certificateValidTo: pair.validTo, privateKeyStoredOnDisk: false,
          trustStoreChanged: false, backendHostPorts: 0, bundleSha256: sha256(await readFile(bundle)),
        } };
        await waitFor(async () => (await request(origin + "/")).status === 404, signal, "CANDIDATE_DEPLOYMENT_EDGE_START_FAILED", 15000);
        return edge;
      } finally { pair.key.fill(0); }
    },
    async writePackage(origin: string, slot: "original" | "restored") {
      const pack = handoff ? createHandoffPackage(id, origin, slot, handoff.directory) : createPrivateCandidatePackage(id, origin, slot);
      await writeFile(join(directory, "compose.json"), JSON.stringify(pack.compose, null, 2));
      await writeFile(join(directory, `${pack.names.realm}-realm.json`), JSON.stringify(pack.realm, null, 2));
    },
    async up(roles: DeploymentRole[], secrets: NodeJS.ProcessEnv) {
      signal.throwIfAborted();
      const compose = ["compose", "--env-file", join(directory, "empty.env"), "-f", join(directory, "compose.json"), "-p", `ido-deploy-${id}`];
      if (handoff) {
        await verifyCandidateHandoff(handoff.directory, handoff.manifestSha256);
        await docker([...compose, "create", "--no-build", "--pull", "never", ...roles], { CANDIDATE_PROXY_ADDRESS: secrets.CANDIDATE_PROXY_ADDRESS });
        for (const role of ["app-db", "identity-db", "identity", "api"] as const) {
          if (!roles.includes(role)) continue;
          const item = await one(role);
          if (!item.State.Running) {
            const bytes = candidateSecretInput(role, secrets);
            const child = spawn("docker", ["--host", endpoint, "container", "start", "--attach", "--interactive", item.Id],
              { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
            const ended = new Promise<number | null>(resolve => { child.once("error", () => resolve(null)); child.once("close", resolve); });
            secretChildren.set(item.Id, { child, ended }); child.stdout.resume(); child.stderr.resume();
            child.stdin.once("error", () => { bytes.fill(0); child.kill(); });
            child.stdin.end(bytes, () => bytes.fill(0));
          }
          if (role.endsWith("-db")) await waitFor(async () => (await one(role)).State.Health?.Status === "healthy", signal, "CANDIDATE_SECRET_DATABASE_START_TIMEOUT", 60000);
        }
      } else await docker([...compose, "up", "--detach", "--no-build", "--pull", "never", ...roles], secrets);
      await inspect();
    },
    async sql(role: "app-db" | "identity-db", sql: string) {
      const item = await one(role), user = role === "app-db" ? "postgres" : "keycloak";
      return (await docker(["container", "exec", "--interactive", item.Id, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", user,
        "-d", role === "app-db" ? `ido_mobile_candidate_${id}` : "keycloak", "-At"], {}, Buffer.from(sql))).trim();
    },
    stopServices,
    async verifyResources(slot: "original" | "restored") {
      const items = await inspect();
      deploymentMust(items.length === 5, "CANDIDATE_DEPLOYMENT_SERVICE_SET_INVALID");
      for (const role of ["app-db", "identity-db"] as const) {
        const item = await one(role), expected = deploymentName(id, `${role === "app-db" ? "app" : "identity"}-${slot}`);
        const data = item.Mounts.filter(mount => mount.Type === "volume");
        deploymentMust(item.Mounts.length === (handoff ? 2 : 1) && data.length === 1 && data[0].Name === expected
          && data[0].Destination === "/var/lib/postgresql/data" && data[0].RW, "CANDIDATE_DEPLOYMENT_DATA_MOUNT_INVALID");
        if (handoff) deploymentMust(item.Mounts.some(mount => mount.Type === "bind" && !mount.RW && mount.Destination === "/candidate-start.sh"), "CANDIDATE_SECRET_LAUNCHER_MOUNT_INVALID");
      }
      for (const name of await list("network")) {
        const [value] = JSON.parse(await docker(["network", "inspect", name])) as unknown[];
        const net = assertDeploymentNetwork(value, id, items.map(item => item.Id));
        if (!resources.networks.includes(net.Id)) resources.networks.push(net.Id);
      }
      deploymentMust((await list("network")).length === 4 && (await list("volume")).length === 4, "CANDIDATE_DEPLOYMENT_RESOURCE_SET_INVALID");
      for (const name of await list("volume")) {
        const [value] = JSON.parse(await docker(["volume", "inspect", name])) as unknown[];
        const volume = assertDeploymentVolume(value, id);
        if (!resources.volumes.includes(volume.Name)) resources.volumes.push(volume.Name);
      }
    },
    async probe(targets: { host: string; port: number }[], outside: boolean) {
      const script = `const net=require('node:net');const targets=JSON.parse(process.argv[1]);Promise.all(targets.map(t=>new Promise(r=>{const s=net.createConnection(t);s.setTimeout(2000);s.once('connect',()=>{s.destroy();r(true)});s.once('error',()=>r(false));s.once('timeout',()=>{s.destroy();r(false)})}))).then(r=>process.stdout.write(JSON.stringify(r)))`;
      const args = ["node", "--eval", script, JSON.stringify(targets)];
      if (!outside) return JSON.parse(await docker(["container", "exec", (await one("edge")).Id, ...args])) as boolean[];
      await docker(["container", "create", "--pull", "never", "--name", deploymentName(id, "probe"), ...labelArgs("probe"),
        "--network", deploymentName(id, "edge"), "--user", "1000:1000", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--memory", "64m", "--pids-limit", "32", CANDIDATE_IMAGE_POLICY.baseImageId, ...args]);
      const item = await one("probe");
      const output = await docker(["container", "start", "--attach", item.Id]);
      deploymentMust((await one("probe")).State.ExitCode === 0, "CANDIDATE_DEPLOYMENT_PROBE_FAILED");
      await docker(["container", "rm", item.Id]); return JSON.parse(output) as boolean[];
    },
    async cleanup() {
      // Pre-validate every resource before the first cleanup mutation. Never prune or remove foreign members.
      const items = await inspect(), networks = await list("network"), volumes = await list("volume");
      for (const name of networks) {
        const [value] = JSON.parse(await docker(["network", "inspect", name])) as unknown[];
        const net = assertDeploymentNetwork(value, id, items.map(item => item.Id));
        if (!resources.networks.includes(net.Id)) resources.networks.push(net.Id);
      }
      for (const name of volumes) {
        const [value] = JSON.parse(await docker(["volume", "inspect", name])) as unknown[];
        assertDeploymentVolume(value, id); if (!resources.volumes.includes(name)) resources.volumes.push(name);
      }
      await stopServices(["edge", "probe", "api", "identity", "app-db", "identity-db"], true);
      if (attached && attachmentEnded) {
        const code = await Promise.race([attachmentEnded, new Promise<null>(resolve => { const timer = setTimeout(() => resolve(null), 5000); timer.unref(); })]);
        if (code === null) { attached.kill(); throw Error("CANDIDATE_DEPLOYMENT_EDGE_EXIT_UNCONFIRMED"); }
      }
      edgeInput?.fill(0);
      for (const name of networks) await docker(["network", "rm", name]);
      for (const name of volumes) await docker(["volume", "rm", name]);
      for (const kind of ["container", "network", "volume"] as const) deploymentMust(!(await list(kind)).length, "CANDIDATE_DEPLOYMENT_CLEANUP_UNCONFIRMED");
    },
  };
}
export async function waitFor(check: () => Promise<boolean>, signal: AbortSignal, code: string, timeout = 120000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    signal.throwIfAborted();
    try { if (await check()) return; } catch { /* Startup only; bounded expiry below is a hard failure. */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw Error(code);
}
