import { spawn } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCandidateV3Tooling } from './mobile-candidate-v3-tooling.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'io.ido.candidate-a4', ROLE = 'io.ido.candidate-a4-role';
const NODE = 'sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df';
const PG = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94';
const KC = 'sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a';
const MEMBERS = { edge: ['edge', 'backend'], api: ['backend', 'app-data'], initializer: ['app-data'], identity: ['backend', 'identity-data'], 'app-db': ['app-data'], 'identity-db': ['identity-data'] };
const NETWORKS = ['edge', 'backend', 'app-data', 'identity-data'];
const VOLUMES = ['app-volume', 'identity-volume'];
const must = (value, code) => { if (!value) throw Error(code); };
const hash = value => createHash('sha256').update(value).digest('hex');
/** Evidence storage is never a prerequisite for resource cleanup. Kept injectable for ENOSPC/EACCES tests. */
export async function candidateV3CleanupAfterFailure(cause, save, stop) {
  let evidencePersistenceFailed = false;
  try { await save(); } catch { evidencePersistenceFailed = true; }
  try { await stop(); }
  catch { throw Object.assign(Error('A4_START_FAILED_CLEANUP_REQUIRES_OWNERSHIP_REVIEW', { cause }), { evidencePersistenceFailed }); }
  throw cause;
}
export async function candidateV3RecoverCreates(creates, discover, adopt) {
  const unconfirmed = [];
  for (const entry of creates.filter(c => !c.resolved)) {
    let item;
    try { item = await discover(entry.kind, entry.name); } catch { unconfirmed.push(entry.name); continue; }
    await adopt(entry.kind, entry.role, item);
    entry.resolved = true; entry.recovered = true;
  }
  return unconfirmed;
}
export async function candidateV3Wait(check, code, timeout = 120000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await check()) return; } catch { /* bounded readiness retry */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw Error(code);
}

/** Public metadata is persisted; passwords, TLS key, tokens and MFA material never are. */
export async function startCandidateV3({ imageReport, toolsCommit, python, vitePath, docker = 'docker', realmExtension, apiEnvironment = {}, apiEntry = 'standard', seedFixture, beforeApi, progress = () => {} }) {
  const pin = JSON.parse(await readFile(imageReport, 'utf8'));
  must(pin.status === 'built-contract-tested' && /^[a-f0-9]{40}$/.test(pin.sourceCommit)
    && /^sha256:[a-f0-9]{64}$/.test(pin.imageId) && /^\d{4}_[a-z0-9_]+$/.test(pin.schema)
    && ['archiveSha256', 'manifestSha256', 'buildInputSha256'].every(k => /^[a-f0-9]{64}$/.test(pin[k])), 'A4_IMAGE_CONTRACT_INVALID');
  // Only explicit non-secret candidate switches can extend the API process configuration.
  must(Object.entries(apiEnvironment).every(([key, value]) => /^CANDIDATE_[A-Z0-9_]+$/.test(key)
    && !/PASSWORD|SECRET|TOKEN|URL|KEY|CANDIDATE_ENTRY|CANDIDATE_DATABASE_NAME/.test(key) && typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value)), 'A4_API_EXTENSION_INVALID');
  must(['standard', 'private-operations'].includes(apiEntry), 'A4_ENTRY_INVALID');
  if (seedFixture) must(apiEntry === 'private-operations' && pin.schema === '0102_ai_private_storage_identity_candidate'
    && /^[a-f0-9]{64}$/.test(apiEnvironment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE ?? '')
    && /^[a-f0-9]{64}$/.test(seedFixture.sha256) && hash(await readFile(seedFixture.path)) === seedFixture.sha256, 'A4_SEED_FIXTURE_PIN_INVALID');
  const tooling = await verifyCandidateV3Tooling(ROOT, toolsCommit ?? pin.toolsCommit);
  const { certificatePair } = await import('./mobile-candidate-tls-runtime.ts');
  const { candidateTlsFetch } = await import('./mobile-candidate-tls-transport.ts');
  const { createTlsCandidatePackage } = await import('./mobile-candidate-tls-policy.ts');
  const { isolatedProcessEnvironment, localDockerEndpoint, verifiedLoopbackPort } = await import('./postgres-verification-policy.ts');
  const id = randomBytes(16).toString('hex'), name = role => `ido-a4-${id}-${role}`;
  const directory = join(ROOT, '.tmp/mobile-candidate-v3', id);
  await mkdir(dirname(directory), { recursive: true });
  await mkdir(directory, { recursive: false });
  const env = isolatedProcessEnvironment(process.env);
  for (const [k, v] of Object.entries(process.env)) if (/^program(?:files|data|w6432)/i.test(k)) env[k] = v;
  async function command(args, input) {
    return new Promise((res, rej) => {
      const child = spawn(docker, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      const parts = []; let size = 0, failed = false;
      const timer = setTimeout(() => { failed = true; child.kill(); }, 45000);
      child.stdout.on('data', b => { size += b.length; if (size > 16_777_216) { failed = true; child.kill(); } else parts.push(b); });
      child.stderr.resume(); child.stdin.on('error', () => { failed = true; });
      child.on('error', () => { clearTimeout(timer); rej(Error('A4_DOCKER_COMMAND_FAILED')); });
      child.on('close', code => { clearTimeout(timer); code === 0 && !failed ? res(Buffer.concat(parts).toString()) : rej(Error('A4_DOCKER_COMMAND_FAILED')); });
      child.stdin.end(input);
    });
  }
  const endpoint = localDockerEndpoint(JSON.parse((await command(['context', 'inspect', '--format', '{{json .Endpoints.docker.Host}}'])).trim()));
  const call = (args, input) => command(['--host', endpoint, ...args], input);
  const labels = role => ['--label', `${OWNER}=${id}`, '--label', `${ROLE}=${role}`];
  const images = { edge: NODE, api: pin.imageId, initializer: pin.imageId, identity: KC, 'app-db': PG, 'identity-db': PG };
  for (const image of new Set(Object.values(images))) {
    const [item] = JSON.parse(await call(['image', 'inspect', image]));
    must(item.Id === image && item.Os === 'linux' && item.Architecture === 'amd64', 'A4_IMAGE_NOT_AVAILABLE');
    if (image === pin.imageId) {
      for (const [key, value] of Object.entries({ 'org.opencontainers.image.revision': pin.sourceCommit, 'io.ido.candidate.archive': pin.archiveSha256,
        'io.ido.candidate.manifest': pin.manifestSha256, 'io.ido.candidate.build-input': pin.buildInputSha256, 'io.ido.candidate.schema': pin.schema }))
        must(item.Config.Labels[key] === value, 'A4_IMAGE_METADATA_MISMATCH');
    }
  }
  const state = { id, directory, image: pin, tooling, creates: [], containers: [], networks: [], volumes: [], exits: [], status: 'starting' };
  const save = () => writeFile(join(directory, 'runtime.json'), JSON.stringify(state, null, 2));
  await save();
  const attached = [];
  async function trackedCreate(kind, role, args) {
    const entry = { kind, role, name: name(role), resolved: false, uncertain: false };
    state.creates.push(entry);
    try { await save(); } catch (error) { state.creates.pop(); throw error; }
    try { return { value: await call(args), entry }; }
    catch (error) { entry.uncertain = true; try { await save(); } catch { /* Cleanup must run even without writable evidence. */ } throw error; }
  }
  async function inspect(role) {
    const owned = state.containers.find(c => c.role === role);
    must(owned, 'A4_SERVICE_NOT_CREATED');
    const [item] = JSON.parse(await call(['container', 'inspect', owned.id]));
    must(item.Id === owned.id && item.Name === '/' + name(role) && item.Image === images[role]
      && item.Config.Labels[OWNER] === id && item.Config.Labels[ROLE] === role && item.HostConfig.Privileged === false
      && JSON.stringify(Object.keys(item.NetworkSettings.Networks).sort()) === JSON.stringify(MEMBERS[role].map(name).sort()), 'A4_CONTAINER_OWNERSHIP_FAILED');
    must(role === 'edge' || Object.keys(item.HostConfig.PortBindings ?? {}).length === 0, 'A4_BACKEND_PUBLISHED');
    if (['edge', 'api', 'initializer'].includes(role)) must(item.HostConfig.ReadonlyRootfs && item.Config.User === '1000:1000'
      && item.HostConfig.CapDrop.includes('ALL') && item.HostConfig.SecurityOpt.some(s => s.startsWith('no-new-privileges')), 'A4_HARDENING_FAILED');
    return item;
  }
  async function create(role, args, cmd) {
    const created = await trackedCreate('container', role, ['container', 'create', '--pull', 'never', '--platform', 'linux/amd64', '--name', name(role), ...labels(role),
      ...MEMBERS[role].flatMap(net => ['--network', `name=${name(net)},alias=${role}`]), '--interactive', '--restart', 'no',
      '--security-opt', 'no-new-privileges', ...args, images[role], ...cmd]);
    const result = created.value.trim();
    must(/^[a-f0-9]{64}$/.test(result), 'A4_CREATE_RESULT_INVALID');
    state.containers.push({ role, id: result }); created.entry.resolved = true; await save(); await inspect(role);
  }
  async function attach(role, frame) {
    const item = await inspect(role);
    const child = spawn(docker, ['--host', endpoint, 'container', 'start', '--attach', '--interactive', item.Id], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdout.resume(); child.stderr.resume(); child.stdin.on('error', () => {});
    const ended = new Promise(resolve => { child.once('error', () => resolve(null)); child.once('close', resolve); });
    attached.push({ child, ended });
    if (frame) child.stdin.end(frame, () => frame.fill(0));
    return child;
  }
  const sql = async (role, query) => {
    must(['app-db', 'identity-db'].includes(role), 'A4_SQL_ROLE_INVALID');
    const item = await inspect(role), app = role === 'app-db';
    return (await call(['container', 'exec', '--interactive', item.Id, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', app ? 'postgres' : 'keycloak',
      '-d', app ? `ido_mobile_candidate_${id}` : 'keycloak', '-At'], Buffer.from(query))).trim();
  };
  async function stop() {
    const unconfirmed = await candidateV3RecoverCreates(state.creates, async (kind, expectedName) =>
      JSON.parse(await call([kind, 'inspect', expectedName]))[0], async (kind, role, item) => {
      if (kind === 'container') {
        must(item.Name === '/' + name(role) && item.Image === images[role] && item.Config?.Labels?.[OWNER] === id
          && item.Config?.Labels?.[ROLE] === role && /^[a-f0-9]{64}$/.test(item.Id), 'A4_UNCERTAIN_CONTAINER_UNOWNED');
        if (!state.containers.some(c => c.id === item.Id)) state.containers.push({ role, id: item.Id });
        await inspect(role);
      } else if (kind === 'network') {
        must(item.Name === name(role) && NETWORKS.includes(role) && item.Labels?.[OWNER] === id && item.Labels?.[ROLE] === role
          && item.Driver === 'bridge' && item.Internal === (role !== 'edge') && /^[a-f0-9]{64}$/.test(item.Id), 'A4_UNCERTAIN_NETWORK_UNOWNED');
        if (!state.networks.some(n => n.id === item.Id)) state.networks.push({ role, id: item.Id });
      } else {
        must(kind === 'volume' && item.Name === name(role) && VOLUMES.includes(role) && item.Labels?.[OWNER] === id
          && item.Labels?.[ROLE] === role && item.Driver === 'local' && !Object.keys(item.Options ?? {}).length, 'A4_UNCERTAIN_VOLUME_UNOWNED');
        if (!state.volumes.includes(item.Name)) state.volumes.push(item.Name);
      }
    });
    // Validate every resource before any destructive command. Foreign members fail closed.
    const items = await Promise.all(state.containers.map(c => inspect(c.role)));
    for (const net of state.networks) {
      const [item] = JSON.parse(await call(['network', 'inspect', net.id]));
      must(item.Id === net.id && item.Name === name(net.role) && item.Labels[OWNER] === id && item.Labels[ROLE] === net.role
        && item.Driver === 'bridge' && item.Internal === (net.role !== 'edge')
        && Object.keys(item.Containers ?? {}).every(c => items.some(i => i.Id === c)), 'A4_NETWORK_OWNERSHIP_FAILED');
    }
    for (const vol of state.volumes) {
      const [item] = JSON.parse(await call(['volume', 'inspect', vol]));
      must(item.Name === vol && item.Labels[OWNER] === id && VOLUMES.some(r => name(r) === vol && item.Labels[ROLE] === r)
        && item.Driver === 'local' && !Object.keys(item.Options ?? {}).length, 'A4_VOLUME_OWNERSHIP_FAILED');
    }
    for (const item of items) for (const mount of item.Mounts.filter(m => m.Type === 'volume'))
      must(state.volumes.includes(mount.Name), 'A4_FOREIGN_VOLUME_MOUNT');
    for (const role of ['edge', 'api', 'initializer', 'identity', 'app-db', 'identity-db']) {
      if (!state.containers.some(c => c.role === role)) continue;
      const before = await inspect(role);
      if (before.State.Running) await call(['container', 'stop', '--signal', 'SIGTERM', '--time', '10', before.Id]);
      const after = await inspect(role);
      let graceful = false;
      if (role === 'identity' && before.State.Running) graceful = /\bKeycloak[^\r\n]{0,160}\bstopped in \d+(?:\.\d+)?s\b/.test(
        await call(['container', 'logs', '--since', before.State.StartedAt, '--tail', '80', before.Id]));
      must(!after.State.Running, 'A4_STOP_FAILED');
      state.exits.push({ role, code: after.State.ExitCode, oomKilled: after.State.OOMKilled, daemonError: after.State.Error !== '',
        accepted: !after.State.OOMKilled && after.State.Error === '' && (after.State.ExitCode === 0 || role === 'identity' && after.State.ExitCode === 143 && graceful) });
      await call(['container', 'rm', after.Id]);
    }
    for (const net of state.networks) await call(['network', 'rm', net.id]);
    for (const volume of state.volumes) await call(['volume', 'rm', volume]);
    for (const kind of ['container', 'network', 'volume']) {
      const remaining = await call([kind, 'ls', ...(kind === 'container' ? ['--all'] : []), '--quiet', '--filter', `label=${OWNER}=${id}`]);
      must(!remaining.trim(), 'A4_CLEANUP_UNCONFIRMED');
    }
    for (const { child, ended } of attached) {
      const code = await Promise.race([ended, new Promise(resolve => { const t = setTimeout(() => resolve(null), 5000); t.unref(); })]);
      if (code === null) child.kill();
    }
    state.status = unconfirmed.length ? 'create-outcome-unconfirmed' : 'stopped'; state.removed = unconfirmed.length === 0;
    state.unconfirmedCreates = unconfirmed;
    let evidencePersisted = true;
    try { await save(); } catch { evidencePersisted = false; }
    if (unconfirmed.length) throw Error('A4_CREATE_OUTCOME_UNCONFIRMED');
    return { removed: true, exits: state.exits, evidencePersisted };
  }
  try {
    for (const role of NETWORKS) {
      const created = await trackedCreate('network', role, ['network', 'create', '--driver', 'bridge', ...(role === 'edge' ? [] : ['--internal']), ...labels(role), name(role)]);
      const net = created.value.trim(); must(/^[a-f0-9]{64}$/.test(net), 'A4_NETWORK_CREATE_RESULT_INVALID');
      state.networks.push({ role, id: net }); created.entry.resolved = true; await save();
    }
    for (const role of VOLUMES) {
      const created = await trackedCreate('volume', role, ['volume', 'create', '--driver', 'local', ...labels(role), name(role)]);
      must(created.value.trim() === name(role), 'A4_VOLUME_CREATE_RESULT_INVALID');
      state.volumes.push(name(role)); created.entry.resolved = true; await save();
    }
    const { build } = await import(pathToFileURL(resolve(vitePath)).href);
    await build({ root: ROOT, configFile: false, envFile: false, publicDir: false, logLevel: 'silent', build: {
      ssr: join(ROOT, 'ops/mobile-candidate/private-edge.ts'), outDir: directory, emptyOutDir: false, target: 'node24', minify: false,
      rollupOptions: { output: { entryFileNames: 'private-edge.mjs' } } } });
    const pair = await certificatePair(id, python);
    let edge;
    try {
      await create('edge', ['--publish', '127.0.0.1::8443', '--user', '1000:1000', '--read-only', '--cap-drop', 'ALL', '--memory', '128m', '--pids-limit', '64',
        '--mount', `type=bind,src=${join(directory, 'private-edge.mjs')},dst=/private-edge.mjs,readonly`], ['node', '/private-edge.mjs']);
      const child = await attach('edge'); let port;
      await candidateV3Wait(async () => { const item = await inspect('edge'); if (!item.State.Running) return false;
        port = verifiedLoopbackPort(item.NetworkSettings.Ports['8443/tcp']); return true; }, 'A4_EDGE_START_FAILED', 15000);
      const origin = `https://127.0.0.1:${port}`, frame = Buffer.from(JSON.stringify({ id, origin, certificate: pair.certificate, key: pair.key.toString() }));
      child.stdin.end(frame, () => frame.fill(0));
      edge = { origin, fetch: candidateTlsFetch(origin, pair.certificate), certificate: pair.certificate };
      await candidateV3Wait(async () => (await edge.fetch(origin + '/')).status === 404, 'A4_EDGE_TLS_FAILED', 15000);
      state.origin = origin; state.certificateFingerprint256 = pair.fingerprint256;
      await writeFile(join(directory, 'public-ca.pem'), pair.certificate, { flag: 'wx' });
    } finally { pair.key.fill(0); }
    progress('tls-edge-ready');
    const passwords = Object.fromEntries(['app', 'identity', 'a', 'b'].map(k => [k, randomBytes(32).toString('hex')]));
    const base = createTlsCandidatePackage(id, edge.origin);
    const extension = realmExtension ? await realmExtension(base.realm, { id, origin: edge.origin }) : { realm: base.realm };
    must(extension.realm.realm === base.realm.realm && extension.realm.sslRequired === 'all', 'A4_REALM_EXTENSION_INVALID');
    const extra = extension.identityEnvironment ?? {};
    must(Object.keys(extra).every(k => k === 'CANDIDATE_ADMIN_PASSWORD') && Object.values(extra).every(v => /^[a-f0-9]{64}$/.test(v)), 'A4_IDENTITY_SECRET_FRAME_INVALID');
    const realmJson = JSON.stringify(extension.realm, null, 2);
    must([...Object.values(passwords), ...Object.values(extra)].every(secret => !realmJson.includes(secret)), 'A4_REALM_CONTAINS_SECRET');
    await writeFile(join(directory, 'realm.json'), realmJson, { flag: 'wx' });
    let launcher = (await readFile(join(ROOT, 'ops/mobile-candidate/runtime-public/service-start.sh'), 'utf8')).replaceAll('\r\n', '\n');
    if (extra.CANDIDATE_ADMIN_PASSWORD) launcher = launcher.replace('secret_line CANDIDATE_B_PASSWORD', 'secret_line CANDIDATE_B_PASSWORD\n    secret_line CANDIDATE_ADMIN_PASSWORD');
    await writeFile(join(directory, 'service-start.sh'), launcher, { flag: 'wx' });
    const serviceMount = ['--mount', `type=bind,src=${join(directory, 'service-start.sh')},dst=/candidate-start.sh,readonly`, '--entrypoint', '/bin/bash'];
    const envArgs = object => Object.entries(object).flatMap(([k, v]) => ['--env', `${k}=${v}`]);
    for (const role of ['app-db', 'identity-db']) {
      const app = role === 'app-db', user = app ? 'postgres' : 'keycloak', db = app ? base.names.database : 'keycloak';
      await create(role, ['--memory', '256m', '--pids-limit', '128', ...serviceMount, ...envArgs({ POSTGRES_USER: user, POSTGRES_DB: db }),
        '--mount', `type=volume,src=${name(app ? 'app-volume' : 'identity-volume')},dst=/var/lib/postgresql/data`,
        '--health-cmd', `pg_isready -U ${user} -d ${db}`, '--health-interval', '1s', '--health-timeout', '3s', '--health-retries', '60'], ['/candidate-start.sh', role]);
      await attach(role, Buffer.from(passwords[app ? 'app' : 'identity'] + '\n'));
      await candidateV3Wait(async () => (await inspect(role)).State.Health?.Status === 'healthy', 'A4_DATABASE_START_FAILED', 60000);
    }
    const proxy = (await inspect('edge')).NetworkSettings.Networks[name('backend')].IPAddress;
    await create('identity', ['--memory', '1g', '--pids-limit', '256', ...serviceMount,
      ...envArgs({ KC_DB_URL: 'jdbc:postgresql://identity-db:5432/keycloak', KC_DB_USERNAME: 'keycloak',
        KC_HOSTNAME: edge.origin + '/mobile-candidate/auth', KC_HOSTNAME_STRICT: 'true', KC_HOSTNAME_BACKCHANNEL_DYNAMIC: 'false',
        KC_HTTP_RELATIVE_PATH: '/mobile-candidate/auth', KC_PROXY_TRUSTED_ADDRESSES: proxy }),
      '--mount', `type=bind,src=${join(directory, 'realm.json')},dst=/opt/keycloak/data/import/${base.names.realm}-realm.json,readonly`], ['/candidate-start.sh', 'identity']);
    await attach('identity', Buffer.from([passwords.identity, passwords.a, passwords.b, ...Object.values(extra)].join('\n') + '\n'));
    const issuer = `${edge.origin}/mobile-candidate/auth/realms/${base.names.realm}`;
    await candidateV3Wait(async () => { const r = await edge.fetch(issuer + '/.well-known/openid-configuration'); return r.status === 200 && (await r.json()).issuer === issuer; }, 'A4_IDENTITY_START_FAILED');
    progress('identity-and-databases-ready');
    const secretReaderMount = ['--mount', `type=bind,src=${join(ROOT, 'scripts/mobile-candidate-secret-input.ts')},dst=/candidate-secret-input.ts,readonly`];
    if (seedFixture) {
      must(hash(await readFile(seedFixture.path)) === seedFixture.sha256, 'A4_SEED_FIXTURE_CHANGED');
      await create('initializer', ['--user', '1000:1000', '--read-only', '--cap-drop', 'ALL', '--memory', '256m', '--pids-limit', '128',
        ...secretReaderMount, ...envArgs({ CANDIDATE_DATABASE_NAME: base.names.database, CANDIDATE_PRIVATE_OPERATIONS_SCOPE: apiEnvironment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE }),
        '--mount', `type=bind,src=${join(ROOT, 'ops/mobile-candidate/initialize-v3.mjs')},dst=/candidate-initialize.mjs,readonly`,
        '--mount', `type=bind,src=${resolve(seedFixture.path)},dst=/app/tests/fixtures/private-operations-runtime-seed.ts,readonly`], ['node', '/candidate-initialize.mjs']);
      await attach('initializer', Buffer.from(passwords.app + '\n'));
      // Wait for the attached process to really start and complete; an unstarted created container is not success.
      await candidateV3Wait(async () => { const item = await inspect('initializer'); return Date.parse(item.State.StartedAt) > 0 && !item.State.Running; }, 'A4_INITIALIZATION_TIMEOUT', 60000);
      const job = await inspect('initializer');
      if (job.State.ExitCode !== 0) {
        const lines = (await call(['container', 'logs', '--tail', '30', job.Id])).split(/\r?\n/);
        for (const line of lines) { let event; try { event = JSON.parse(line); } catch { continue; }
          if (event?.event === 'a4-initialization-failed' && ['secret', 'imports', 'empty-database', 'migrate-101', 'legacy-seed', 'migrate-102', 'review-seed'].includes(event.stage)
            && /^[A-Z0-9_]{2,140}$/.test(event.code ?? '')) state.initializationFailure = { stage: event.stage, code: event.code };
        }
        try { await save(); } catch { /* Cleanup remains mandatory. */ }
      }
      must(job.State.ExitCode === 0 && !job.State.OOMKilled && job.State.Error === '', 'A4_INITIALIZATION_FAILED');
      must(hash(await readFile(seedFixture.path)) === seedFixture.sha256, 'A4_SEED_FIXTURE_CHANGED');
      must(await sql('app-db', 'select count(*) from ai_private_results where storage_identity is null;') === '26', 'A4_INITIALIZATION_ROWS_INVALID');
      await call(['container', 'rm', job.Id]);
      state.containers = state.containers.filter(c => c.role !== 'initializer');
      state.initialization = { containerId: job.Id, imageId: pin.imageId, fixtureSha256: seedFixture.sha256, syntheticLegacyRows: 26, syntheticReviewSample: true, removed: true, exitCode: 0 };
      await save(); progress('synthetic-101-seed-102-initialized');
    }
    if (beforeApi) await beforeApi({ id, sql, image: pin, directory });
    const publicApiLauncher = join(ROOT, 'ops/mobile-candidate/api-start-v3.mjs');
    await create('api', ['--user', '1000:1000', '--read-only', '--cap-drop', 'ALL', '--memory', '512m', '--pids-limit', '128', '--init',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=67108864', '--mount', `type=bind,src=${publicApiLauncher},dst=/candidate-api-start.mjs,readonly`,
      ...secretReaderMount, ...envArgs({ APP_ORIGIN: edge.origin, CANDIDATE_ENTRY: apiEntry, CANDIDATE_DATABASE_NAME: base.names.database, OIDC_ISSUER_URL: issuer, OIDC_AUDIENCE: 'ido-app-api',
        OIDC_JWKS_URL: `http://identity:8080/mobile-candidate/auth/realms/${base.names.realm}/protocol/openid-connect/certs`, API_SHUTDOWN_TIMEOUT_MS: '3000', ...apiEnvironment })], ['node', '/candidate-api-start.mjs']);
    await attach('api', Buffer.from(passwords.app + '\n'));
    must(JSON.stringify(await verifyCandidateV3Tooling(ROOT, tooling.toolsCommit)) === JSON.stringify(tooling), 'A4_TOOLING_CHANGED_DURING_START');
    state.status = 'running'; state.bundleSha256 = hash(await readFile(join(directory, 'private-edge.mjs'))); await save();
    return { id, directory, image: pin, tooling, edge, issuer, passwords, admin: extension.admin, initialization: state.initialization, sql, inspect, stop,
      async migrationManifest() { return JSON.parse(await call(['container', 'exec', (await inspect('api')).Id, 'node', '--input-type=module', '--eval',
        (apiEntry === 'standard' ? "import {postgresSchemaMigrations as m} from './server/storage/postgres/schema-migrations.ts';" :
          "import {privateOperationsRuntimeMigrations as m} from './server/candidates/private-operations-runtime.ts';") + " console.log(JSON.stringify(m.map(({id,checksum})=>({id,checksum}))));"])); },
      async imageProbe() { return JSON.parse(await call(['container', 'exec', (await inspect('api')).Id, 'node', 'verify-image.mjs'])); },
      async diagnostics() { return Promise.all(state.containers.map(async c => { const item = await inspect(c.role); return { role: c.role, running: item.State.Running, exitCode: item.State.ExitCode,
        failureCode: (await call(['container', 'logs', '--tail', '60', item.Id])).match(/\b(?:SCHEMA_[A-Z_]+|CANDIDATE_SECRET_API_START_FAILED|MISSING_APP_ORIGIN|ERR_MODULE_NOT_FOUND|ECONNREFUSED|ENOTFOUND)\b/)?.[0] ?? null }; })); } };
  } catch (error) {
    state.status = 'failed';
    await candidateV3CleanupAfterFailure(error, save, stop);
  }
}
