import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSpikeConfiguration } from '../configuration.cjs';

const project = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const require = createRequire(import.meta.url);
const expo = path.dirname(require.resolve('expo/package.json'));
const autolinking = path.resolve(path.dirname(require.resolve('expo-modules-autolinking/package.json', { paths: [expo] })), 'bin/expo-modules-autolinking.js');
const inputPath = path.join(project, 'spike.public.json');
const original = readFileSync(inputPath, 'utf8');
const input = JSON.parse(original);
resolveSpikeConfiguration(input);
function run(script, args, cwd = project) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Assembly verification failed: ${result.error?.message ?? result.stderr ?? result.status}`);
  return result.stdout;
}
function prebuild() {
  const target = path.resolve(project, 'android');
  // --clean deletes generated files: refuse symlinks/junctions or any target outside this spike.
  assert.equal(path.dirname(target), project);
  if (existsSync(target)) assert.equal(realpathSync(target).toLowerCase(), target.toLowerCase());
  run(path.join(expo, 'bin/cli'), ['prebuild', '--platform', 'android', '--no-install', '--clean']);
}
function verify(environment) {
  // Configuration generation only. Neither registry nor server registration is changed.
  const candidate = { ...input, environment, oidcRegistrationVerified: false, alipay: null };
  writeFileSync(inputPath, `${JSON.stringify(candidate, null, 2)}\n`);
  prebuild();
  const scope = resolveSpikeConfiguration(candidate);
  const manifest = readFileSync(path.join(project, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.ok(manifest.includes(`android:scheme="${scope.scheme}"`));
  assert.ok(!manifest.includes('android:scheme="fcztcx"'));
  for (const other of ['ido-alipay-spike', 'ido-alipay-spike-release']) if (other !== scope.scheme) {
    assert.ok(!manifest.includes(`android:scheme="${other}"`)); assert.ok(!manifest.includes(`android:scheme="exp+${other}"`));
  }
  assert.ok(manifest.includes('android:allowBackup="false"')); assert.ok(manifest.includes('android:usesCleartextTraffic="false"'));
  for (const variant of ['debug', 'debugOptimized']) {
    const overlay = readFileSync(path.join(project, `android/app/src/${variant}/AndroidManifest.xml`), 'utf8');
    assert.ok(overlay.includes('android:usesCleartextTraffic="false"'), `${variant} must not re-enable cleartext HTTP`);
    assert.ok(overlay.includes('android:allowBackup="false"'));
  }
  for (const permission of ['READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'VIBRATE', ...(environment === 'release-evidence' ? ['SYSTEM_ALERT_WINDOW'] : [])]) {
    const declaration = manifest.match(new RegExp(`<uses-permission[^>]*android:name="android.permission.${permission}"[^>]*>`, 'u'))?.[0];
    assert.ok(!declaration || declaration.includes('tools:node="remove"'), `${permission} must be absent or removed by manifest merger`);
  }
  const gradle = readFileSync(path.join(project, 'android/app/build.gradle'), 'utf8');
  assert.ok(gradle.includes(`applicationId '${scope.applicationId}'`) || gradle.includes(`applicationId "${scope.applicationId}"`));
  const properties = readFileSync(path.join(project, 'android/gradle.properties'), 'utf8');
  assert.match(properties, /newArchEnabled=true/u);
  assert.match(properties, /android.enableMinifyInReleaseBuilds=true/u);
  assert.match(properties, /android.enableShrinkResourcesInReleaseBuilds=true/u);
  const native = JSON.parse(run(autolinking, ['resolve', '--platform', 'android', '--json']));
  const modules = native.modules.filter(item => item.packageName === '@fcztcx-spikes/alipay');
  assert.equal(modules.length, 1); assert.equal(modules[0].packageVersion, '0.1.0');
  assert.equal(realpathSync(modules[0].projects[0].sourceDir), realpathSync(path.join(project, 'modules/alipay/android')));
  assert.equal(modules[0].projects[0].modules[0].classifier, 'com.fcztcx.spike.alipay.IdoAlipayModule');
  console.log(`${environment}: CNG, isolated callbacks, permissions and native autolinking passed (not a Gradle build)`);
}
try {
  verify('development'); verify('release-evidence');
  const consumer = JSON.parse(run(autolinking, ['resolve', '--platform', 'android', '--json'], path.resolve(project, '../..')));
  assert.equal(consumer.modules.some(item => item.packageName === '@fcztcx-spikes/alipay'), false);
  console.log('Consumer native autolinking excludes the Alipay spike.');
} finally {
  writeFileSync(inputPath, original);
  prebuild();
}
