// Public read-only check after the user's server switch. No account, token or image body is read.
import { request } from 'node:https';
const origin = 'https://staging.fcztcx.com/mobile-candidate/app-api';
const id = '00000000-0000-4000-8000-000000000000';
const paths = ['wearable', 'vehicle-product'].flatMap(family => [
  ...['work', 'favorite', 'cart'].map(source => `/api/ai/${family}/sources/${source}/${id}/content`),
  `/api/ai/${family}/source-media/content`,
]);
function probe(path) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const req = request(origin + path, { method: 'GET', agent: false, rejectUnauthorized: true,
      headers: { Accept: 'image/jpeg', 'Accept-Encoding': 'identity', Connection: 'close' } }, response => {
      const value = { path, status: response.statusCode, cache: response.headers['cache-control'] ?? null };
      if (response.socket.authorized !== true) finish(Error('TLS_NOT_VERIFIED'));
      else finish(null, value);
      response.destroy(); // Anonymous denial is sufficient; never collect a private body.
    });
    const timer = setTimeout(() => { finish(Error('PUBLIC_PROBE_TIMEOUT')); req.destroy(); }, 8000);
    req.on('error', error => finish(Error(error.code ?? 'PUBLIC_PROBE_FAILED')));
    req.end();
  });
}
try {
  if (process.argv.length !== 2) throw Error('NO_ARGUMENTS_EXPECTED');
  const observations = [];
  for (let i = 0; i < paths.length; i += 2) observations.push(...await Promise.all(paths.slice(i, i + 2).map(probe)));
  const passed = observations.every(value => value.status === 401 && value.cache === 'private, no-store');
  console.log(JSON.stringify({ status: passed ? 'creation-private-image-edge-live' : 'creation-private-image-edge-not-ready',
    checkedAt: new Date().toISOString(), readOnly: true, authenticatedImagesVerified: false, paidCalls: 0, observations }, null, 2));
  process.exitCode = passed ? 0 : 1;
} catch (error) {
  console.error(JSON.stringify({ status: 'creation-private-image-edge-check-failed', code: error.message, readOnly: true }));
  process.exitCode = 1;
}
