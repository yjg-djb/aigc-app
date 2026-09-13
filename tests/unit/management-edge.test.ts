// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { expect, it } from 'vitest';
import { managementProxyRoute } from '../../ops/management/edge-routes.ts';
import { candidateProxyRoute } from '../../scripts/mobile-candidate-tls-policy.ts';
import { admitAiRoute } from '../../ops/agent-experience/edge-admission.ts';
import { loadManagementWeb } from '../../ops/management/web-assets.mjs';

const id = '34bcd68236c945dcaa6c181b1d505867';
it('adds only the two independent realm prefixes and preserves APP, Agent and admission policy', () => {
  for (const domain of ['store', 'platform']) {
    for (const tail of ['.well-known/openid-configuration', 'protocol/openid-connect/auth?client_id=ido-platform', 'login-actions/authenticate?session_code=public']) {
      const path = `/mobile-candidate/auth/realms/ido-${domain}/${tail}`;
      expect(managementProxyRoute(path, id, true)).toEqual({ service: 'identity', path });
    }
  }
  for (const path of ['/mobile-candidate/app-api/api/admin/users', '/mobile-candidate/app-api/api/merchant/store',
    '/mobile-candidate/app-api/api/ai/try-on/source-media/content?access_token=public',
    '/mobile-candidate/app-api/api/agent-runtime/api/v1/production/tasks',
    `/mobile-candidate/auth/realms/ido-candidate-${id}/protocol/openid-connect/auth`]) {
    const route = managementProxyRoute(path, id, true);
    expect(route).toEqual(candidateProxyRoute(path, id, true));
    if (route.service === 'api') expect(admitAiRoute(route, 'POST', false)).toBe(false);
  }
  for (const path of ['/mobile-candidate/auth/admin/realms', '/mobile-candidate/auth/realms/master/protocol/openid-connect/auth',
    '/mobile-candidate/auth/realms/ido-store-evil/.well-known/openid-configuration', '/mobile-candidate/auth/realms/ido-store/../master/x',
    '/mobile-candidate/auth/realms/ido-store/%2e%2e/master/x', '/mobile-candidate/auth/realms/ido-platform//admin',
    '/mobile-candidate/auth/realms/ido-platform/%252fadmin', '/mobile-candidate/auth/realms/ido-platform/x#fragment',
    '/mobile-candidate/app-api/api/agent-runtime/admin', '/api/admin/users'])
    expect(() => managementProxyRoute(path, id, true)).toThrow();
});

it('serves verified management deep links over HTTP, blocks hidden files and tampered build artifacts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ido-management-web-test-'));
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const files = [{ path: 'index.html', content: '<!doctype html><title>Management</title>' },
    { path: 'assets/main-abc123.js', content: 'export const identity = "ido-platform";' }];
  let server: ReturnType<typeof createServer> | undefined;
  try {
    await mkdir(join(directory, 'assets'));
    for (const file of files) await writeFile(join(directory, file.path), file.content);
    const manifest = JSON.stringify({ format: 'ido-management-web-v1', origin: 'https://staging.fcztcx.com', basePath: '/manage/',
      environment: { VITE_APP_RUNTIME_MODE: 'staging' }, files: files.map(file => ({ path: file.path, bytes: Buffer.byteLength(file.content), sha256: sha(file.content) })) });
    await writeFile(join(directory, 'management-web-manifest.json'), manifest);
    const handler = await loadManagementWeb(directory, sha(manifest), 'https://staging.fcztcx.com');
    server = createServer((request, response) => { if (!handler(request, response)) { response.writeHead(418); response.end(); } });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw Error('PORT_REQUIRED');
    const origin = `http://127.0.0.1:${address.port}`;
    for (const path of ['/manage', '/manage/', '/manage/store/orders', '/manage/platform/users?code=public&state=public']) {
      const response = await fetch(origin + path);
      expect(response.status).toBe(200); expect(await response.text()).toBe(files[0]!.content);
      expect(response.headers.get('cache-control')).toBe('no-store'); expect(response.headers.get('x-frame-options')).toBe('DENY');
    }
    const head = await fetch(origin + '/manage/assets/main-abc123.js', { method: 'HEAD' });
    expect(head.status).toBe(200); expect(await head.text()).toBe(''); expect(head.headers.get('content-type')).toContain('javascript');
    for (const path of ['/manage/assets/missing.js', '/manage/.vite/manifest.json', '/manage/management-web-manifest.json', '/manage/.env', '/manage/%252e%252e/server'])
      expect((await fetch(origin + path)).status).toBe(404);
    expect((await fetch(origin + '/manage/platform', { method: 'POST', body: 'x' })).status).toBe(405);
    expect((await fetch(origin + '/mobile-candidate/app-api/api/account')).status).toBe(418);
    expect((await fetch(origin + '/')).status).toBe(418);
    await expect(loadManagementWeb(directory, '0'.repeat(64), 'https://staging.fcztcx.com')).rejects.toThrow('MISMATCH');
    await expect(loadManagementWeb(directory, sha(manifest), 'https://wrong.example')).rejects.toThrow('INVALID');
    await writeFile(join(directory, files[1]!.path), 'tampered');
    await expect(loadManagementWeb(directory, sha(manifest), 'https://staging.fcztcx.com')).rejects.toThrow('MISMATCH');
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
