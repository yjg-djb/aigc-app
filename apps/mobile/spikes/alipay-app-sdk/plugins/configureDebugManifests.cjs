const { realpath } = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig } = require('expo/config-plugins');
const { configureAlipaySpikeManifest } = require('./spikePolicy.cjs');
const samePath = (left, right) => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

async function configureDebugManifests(androidRoot) {
  const root = await realpath(androidRoot);
  if (!samePath(root, path.resolve(androidRoot))) throw new Error('Generated Android root must not be redirected');
  const prepared = [];
  for (const variant of ['debug', 'debugOptimized']) {
    const target = path.join(root, 'app', 'src', variant, 'AndroidManifest.xml');
    const actual = await realpath(target);
    if (!samePath(actual, target)) throw new Error('Debug manifest must remain inside its generated variant');
    const manifest = await AndroidConfig.Manifest.readAndroidManifestAsync(target);
    prepared.push({ target, manifest: configureAlipaySpikeManifest(manifest) });
  }
  // Validate both overlays before writing either. CNG owns these generated files.
  for (const { target, manifest } of prepared) await AndroidConfig.Manifest.writeAndroidManifestAsync(target, manifest);
}

module.exports = { configureDebugManifests };
