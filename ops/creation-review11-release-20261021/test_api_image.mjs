/** Run with REVIEW11_API_FIXTURE_ROOT pointing only to a fixed-Git-exported fixture directory. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyDesignProcesses } from './verify-api-design-processes.mjs';
import { verifyManifest, verifyServerTree } from './verify-api-image.mjs';

const sha = raw => createHash('sha256').update(raw).digest('hex');
const pin = raw => ({ bytes: raw.length, sha256: sha(raw) });
const fixtureRoot = process.env.REVIEW11_API_FIXTURE_ROOT;
assert.ok(fixtureRoot, 'REVIEW11_API_FIXTURE_ROOT must be a committed-source export, not the working tree');
const fixture = JSON.parse(readFileSync(join(fixtureRoot, 'fixed-source-manifest.json')));
assert.equal(fixture.sourceCommit, '631f201c90eafcd9560931a756e0b5f4a7f4556c');
assert.deepEqual(fixture.files, {
  'design-styles.ts': { bytes: 9581, sha256: 'e330f0ec29df4515e1f0cc3e7017689ab22812e3ad349b5fcebf1413bfcb3fe1' },
  'design-text.ts': { bytes: 4363, sha256: '7615e4f75b6e4f970f0bc2865071e1f32e100d862a59ace3e309e02186c76ae3' },
  'design-zones.ts': { bytes: 22648, sha256: '4cd0f8383f929ed7888a974a7953c6e7f9474ab41659768daeeb98c0e4c387b9' },
});
for (const [name, expected] of Object.entries(fixture.files)) {
  assert.deepEqual(pin(readFileSync(join(fixtureRoot, name))), expected);
}
const zones = await import(pathToFileURL(join(fixtureRoot, 'design-zones.ts')));
const styles = await import(pathToFileURL(join(fixtureRoot, 'design-styles.ts')));
const expected = JSON.parse(readFileSync(new URL('./api-process-contracts.expected.json', import.meta.url)));
function removeFixture(directory) {
  assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep + 'ido-review11-api-'));
  rmSync(directory, { recursive: true });
}

test('all old and new process contracts pass against exact committed TypeScript modules', () => {
  assert.deepEqual(verifyDesignProcesses(zones, styles), expected);
});

test('legacy-only parser fails added process proof', () => {
  const legacy = { ...zones, designZones: value => zones.designZones(value).filter(zone =>
    !zone.processes.some(process => ['UV 打印', '热升华', '丝网印刷', '烫金', '激光雕刻图案'].includes(process))) };
  assert.throws(() => verifyDesignProcesses(legacy, styles), /REVIEW11_PROCESS_PARSE/);
});

test('silently replacing an explicit process fails proof', () => {
  const changed = { ...zones, chooseComposition: input => {
    const attributes = { ...input.attributes };
    delete attributes['定制·工艺'];
    return zones.chooseComposition({ ...input, attributes });
  } };
  assert.throws(() => verifyDesignProcesses(changed, styles), /REVIEW11_EXPLICIT_PROCESS_SUBSTITUTED/);
});

test('silently discarding text effects fails proof', () => {
  const changed = { ...zones, chooseComposition: input => {
    const result = zones.chooseComposition(input);
    return result.command?.text ? { command: { ...result.command, text: { ...result.command.text, effect: 'none' } } } : result;
  } };
  assert.throws(() => verifyDesignProcesses(changed, styles), /REVIEW11_TEXT_EFFECT/);
});

test('discarding extra colors instead of returning process conflict fails proof', () => {
  const changed = { ...zones, chooseComposition: input => zones.chooseComposition({ ...input,
    brief: { ...input.brief, colors: input.brief.colors?.slice(0, 1) } }) };
  assert.throws(() => verifyDesignProcesses(changed, styles), /REVIEW11_PROCESS_COLOR_LIMIT/);
});

test('negative prompt contradicting explicit gradient fails proof', () => {
  const changed = { ...zones, chooseComposition: input => {
    const result = zones.chooseComposition(input);
    return result.command?.artwork ? { command: { ...result.command, artwork: { ...result.command.artwork,
      negative_prompt: result.command.artwork.negative_prompt + '，彩虹渐变' } } } : result;
  } };
  assert.throws(() => verifyDesignProcesses(changed, styles), /REVIEW11_EXPLICIT_COMPLEX_REQUEST/);
});

test('style options exposing unavailable full-color recipes fail proof', () => {
  const changed = { ...styles, designStyleOptions: value => styles.designStyleOptions({ ...value,
    allowedProcesses: ['UV 打印'], designZones: value.designZones.map(zone => ({ ...zone, processes: ['UV 打印'] })) }) };
  assert.throws(() => verifyDesignProcesses(zones, changed), /REVIEW11_STYLE_OPTIONS/);
});

function manifestFixture(callback) {
  const directory = mkdtempSync(join(tmpdir(), 'ido-review11-api-proof-'));
  try {
    const verificationFiles = {};
    for (const [input, output] of [['verify-api-image.mjs', 'verify-review11-release-image.mjs'],
      ['verify-api-design-processes.mjs', 'verify-api-design-processes.mjs']]) {
      const raw = readFileSync(new URL('./' + input, import.meta.url));
      verificationFiles[output] = pin(raw);
      writeFileSync(join(directory, output), raw);
    }
    const source = { format: 'ido-review11-release-overlay-v1', sourceCommit: fixture.sourceCommit,
      parentImage: 'sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37',
      parentSourceManifestSha256: 'cdc715458571f0a1a03abed4b987bb6bcfdef95794ba20618e76a168f9b18e4d',
      schemaChanges: 0, nativeChanges: 0, paymentProviderChanges: 0,
      serverFiles: 586, changedServerFiles: 2, addedServerFiles: 0, verificationFiles,
      files: Object.fromEntries(Array.from({ length: 586 }, (_, index) => ['server/' + index + '.ts', pin(Buffer.from('fixed'))])) };
    const save = () => { const raw = Buffer.from(JSON.stringify(source));
      writeFileSync(join(directory, 'review11-release-source.json'), raw); return sha(raw); };
    callback(directory, source, save);
  } finally { removeFixture(directory); }
}

test('exact fixed parent and candidate source manifest with both verifier hashes passes', () => {
  manifestFixture((directory, source, save) => assert.deepEqual(verifyManifest(directory, save()), source));
});

test('unbound manifest and changed verifier are rejected before module checks', () => {
  manifestFixture((directory, source, save) => {
    const hash = save();
    assert.throws(() => verifyManifest(directory, 'a'.repeat(64)), /REVIEW11_MANIFEST_CHANGED/);
    writeFileSync(join(directory, 'verify-api-design-processes.mjs'), 'unreviewed');
    assert.throws(() => verifyManifest(directory, hash), /REVIEW11_SOURCE_CHANGED/);
  });
});

test('wrong parent/source, schema change, count and missing verifier are refused', () => {
  for (const [key, value] of [['sourceCommit', 'a'.repeat(40)], ['parentImage', 'sha256:' + 'a'.repeat(64)],
    ['parentSourceManifestSha256', 'a'.repeat(64)], ['schemaChanges', 1], ['serverFiles', 585], ['changedServerFiles', 3], ['addedServerFiles', 1]]) {
    manifestFixture((directory, source, save) => {
      source[key] = value;
      assert.throws(() => verifyManifest(directory, save()), /REVIEW11_MANIFEST_SCOPE/);
    });
  }
  manifestFixture((directory, source, save) => {
    delete source.verificationFiles['verify-api-design-processes.mjs'];
    assert.throws(() => verifyManifest(directory, save()), /REVIEW11_VERIFIER_MEMBERSHIP/);
  });
});

test('whole server inventory catches inherited drift, extra files and unsafe paths', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ido-review11-api-tree-'));
  try {
    mkdirSync(join(directory, 'server'));
    const raw = Buffer.from('inherited source');
    writeFileSync(join(directory, 'server', 'inherited.ts'), raw);
    const source = { serverFiles: 1, files: { 'server/inherited.ts': pin(raw) } };
    verifyServerTree(directory, source);
    writeFileSync(join(directory, 'server', 'inherited.ts'), 'different');
    assert.throws(() => verifyServerTree(directory, source), /REVIEW11_SOURCE_CHANGED/);
    writeFileSync(join(directory, 'server', 'inherited.ts'), raw);
    writeFileSync(join(directory, 'server', 'extra.ts'), raw);
    assert.throws(() => verifyServerTree(directory, source), /REVIEW11_SOURCE_MEMBERSHIP/);
    assert.throws(() => verifyServerTree(directory, { serverFiles: 1,
      files: { 'server/../escape.ts': pin(raw) } }), /REVIEW11_SOURCE_PATH/);
  } finally { removeFixture(directory); }
});
