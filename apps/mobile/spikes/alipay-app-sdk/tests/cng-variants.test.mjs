import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { configureDebugManifests } = require('../plugins/configureDebugManifests.cjs');
const { AndroidConfig } = require('expo/config-plugins');
async function cleanup(root) {
  const actual = await realpath(root);
  assert.equal(actual.toLowerCase(), path.resolve(root).toLowerCase());
  assert.equal(path.dirname(actual).toLowerCase(), (await realpath(tmpdir())).toLowerCase());
  assert.ok(path.basename(actual).startsWith('alipay-cng-'));
  await rm(actual, { recursive: true, force: true });
}
const overlay = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW"/>
<application android:usesCleartextTraffic="true" tools:replace="android:usesCleartextTraffic" tools:targetApi="28"/>
</manifest>`;

test('actual Expo XML processing removes both Development cleartext overrides and preserves the dev-client permission', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'alipay-cng-variants-'));
  try {
    for (const variant of ['debug', 'debugOptimized']) {
      await mkdir(path.join(root, 'app/src', variant), { recursive: true });
      await writeFile(path.join(root, 'app/src', variant, 'AndroidManifest.xml'), overlay);
    }
    await configureDebugManifests(root);
    const first = await readFile(path.join(root, 'app/src/debug/AndroidManifest.xml'), 'utf8');
    await configureDebugManifests(root);
    assert.equal(await readFile(path.join(root, 'app/src/debug/AndroidManifest.xml'), 'utf8'), first);
    for (const variant of ['debug', 'debugOptimized']) {
      const parsed = await AndroidConfig.Manifest.readAndroidManifestAsync(path.join(root, 'app/src', variant, 'AndroidManifest.xml'));
      assert.equal(parsed.manifest.application[0].$['android:usesCleartextTraffic'], 'false');
      assert.equal(parsed.manifest.application[0].$['android:allowBackup'], 'false');
      assert.equal(parsed.manifest.application[0].$['tools:replace'], 'android:usesCleartextTraffic');
      assert.equal(parsed.manifest['uses-permission'][0].$['android:name'], 'android.permission.SYSTEM_ALERT_WINDOW');
    }
  } finally { await cleanup(root); }
});

test('an unexpected missing variant fails before changing the existing overlay', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'alipay-cng-missing-'));
  try {
    const file = path.join(root, 'app/src/debug/AndroidManifest.xml');
    await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, overlay);
    await assert.rejects(configureDebugManifests(root));
    assert.equal(await readFile(file, 'utf8'), overlay);
  } finally { await cleanup(root); }
});
