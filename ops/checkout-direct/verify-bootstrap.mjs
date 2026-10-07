import { spawnSync } from 'node:child_process';

/** Exercise the complete module graph and HTTP startup with no deployment
 * environment, database, provider credentials or external transport. The caller
 * runs in a network-disabled, read-only build/verification container. */
export function verifyCheckoutBootstrap(rootUrl) {
  const script = `
    const root = new URL(process.argv[1]);
    await import(new URL('./server/candidates/agent-app-experience-entry.mjs', root));
    const { startServer } = await import(new URL('./server/bootstrap.mjs', root));
    const runtime = await startServer({ returnRuntime: true, manageSignals: false });
    try {
      const address = runtime.server.address();
      if (!address || typeof address === 'string' || address.address !== '127.0.0.1') throw Error('BOOTSTRAP_ADDRESS');
      const response = await fetch('http://127.0.0.1:' + address.port + '/api/health', { signal: AbortSignal.timeout(5000) });
      const body = await response.json();
      if (response.status !== 200 || body.ok !== true || body.configured?.postgres !== false || body.checkout !== null) throw Error('BOOTSTRAP_HEALTH');
    } finally { await runtime.shutdown('checkout-offline-verification'); }
    console.log('CHECKOUT_BOOTSTRAP_SMOKE_OK');
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, rootUrl.href], {
    env: { NODE_ENV: 'test', APP_RUNTIME_MODE: 'development', SKIP_LOCAL_ENV_FILE: 'true', API_HOST: '127.0.0.1', API_PORT: '0' },
    encoding: 'utf8', timeout: 30000, maxBuffer: 262144, windowsHide: true,
  });
  if (result.error || result.status !== 0 || !result.stdout.trimEnd().endsWith('CHECKOUT_BOOTSTRAP_SMOKE_OK')) {
    // No child stdout/stderr, environment or exception text is published.
    throw Error('CHECKOUT_BOOTSTRAP_SMOKE_FAILED');
  }
  return Object.freeze({ moduleGraph: true, httpStartup: true, gracefulShutdown: true, profile: 'isolated-development', externalNetwork: false, database: false, payment: false });
}
