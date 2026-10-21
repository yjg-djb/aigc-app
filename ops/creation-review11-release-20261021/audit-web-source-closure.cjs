#!/usr/bin/env node
'use strict';

// Read committed public build inputs only. Does not run Vite, install dependencies,
// access network services, inspect environment files, or modify the source repository.
const fs = require('node:fs');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const osPath = require('node:path');
const path = osPath.posix;
const { createRequire, isBuiltin } = require('node:module');

const [repoArg, commitArg, reportArg, ...extra] = process.argv.slice(2);
if (!repoArg || !/^[0-9a-f]{40}$/.test(commitArg || '') || !reportArg || extra.length) {
  throw Error('Usage: node audit-web-source-closure.cjs repository full-commit new-report.json');
}
const repo = osPath.resolve(repoArg);
const reportPath = osPath.resolve(reportArg);
const git = (...args) => cp.execFileSync('git', args, { cwd: repo, maxBuffer: 128 * 1024 * 1024 });
const commit = git('rev-parse', '--verify', commitArg + '^{commit}').toString().trim();
if (commit !== commitArg) throw Error('COMMIT_NOT_EXACT');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const localRequire = createRequire(osPath.join(repo, 'package.json'));
const compilerPath = localRequire.resolve('typescript');
const ts = localRequire('typescript');

const entries = git('ls-tree', '-r', '-z', commit).toString().split('\0').filter(Boolean).map(line => {
  const split = line.indexOf('\t');
  const [mode, kind, oid] = line.slice(0, split).split(' ');
  return { path: line.slice(split + 1), mode, kind, oid };
});
const tree = new Map(entries.map(entry => [entry.path, entry]));
const exact = [
  'management.html', 'vite.config.ts', 'postcss.config.mjs',
  'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', 'tsconfig.server.json',
  'scripts/verify-bundle-budget.mjs', 'ops/designer-workspace/build-purchase-management.mjs',
];
const selected = entries.filter(entry => entry.path.startsWith('src/')
  || entry.path.startsWith('clients/after-sales/')
  || entry.path.startsWith('clients/phone-registration/')
  || exact.includes(entry.path)).sort((a, b) => a.path.localeCompare(b.path));
for (const name of exact) if (!tree.has(name)) throw Error('MISSING_SUPPORT_INPUT:' + name);
for (const entry of selected) {
  if (entry.kind !== 'blob' || !['100644', '100755'].includes(entry.mode)) throw Error('UNSUPPORTED_SOURCE_MODE:' + entry.path);
}
const batch = cp.execFileSync('git', ['cat-file', '--batch'], {
  cwd: repo, input: selected.map(entry => entry.oid + '\n').join(''), maxBuffer: 128 * 1024 * 1024,
});
const blobs = new Map();
let cursor = 0;
for (const entry of selected) {
  const nl = batch.indexOf(10, cursor);
  const [oid, kind, sizeText] = batch.subarray(cursor, nl).toString().split(' ');
  const size = Number(sizeText);
  if (oid !== entry.oid || kind !== 'blob' || !Number.isSafeInteger(size)) throw Error('BATCH_HEADER');
  blobs.set(entry.path, batch.subarray(nl + 1, nl + 1 + size));
  cursor = nl + 1 + size + 1;
}
if (cursor !== batch.length) throw Error('BATCH_REMAINDER');

const pkg = JSON.parse(blobs.get('package.json'));
const declared = new Set(['dependencies', 'devDependencies', 'peerDependencies']
  .flatMap(key => Object.keys(pkg[key] || {})));
const roots = ['src/management.tsx', 'vite.config.ts', 'postcss.config.mjs', 'scripts/verify-bundle-budget.mjs'];
const seen = new Set(), todo = [...roots], edges = [], unresolved = [], ambiguous = [];
const external = new Set(), remote = new Map(), computed = [], globCalls = [], assetConstructors = [];
const importsNoted = [];

function add(from, specifier, kind, line, typeOnly = false) {
  if (/^(?:https?:|data:|#)/.test(specifier)) {
    const key = from + '\0' + specifier;
    const entry = remote.get(key) || { from, url: specifier, kinds: [], accessed: false };
    if (!entry.kinds.includes(kind)) entry.kinds.push(kind);
    remote.set(key, entry);
    return;
  }
  let base;
  if (specifier.startsWith('figma:asset/')) base = 'src/assets/' + specifier.slice('figma:asset/'.length);
  else if (specifier.startsWith('@/')) base = 'src/' + specifier.slice(2);
  else if (specifier.startsWith('.')) base = path.normalize(path.join(path.dirname(from), specifier));
  else if (specifier.startsWith('/')) base = specifier.slice(1);
  else {
    const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
    external.add(name);
    if (!isBuiltin(specifier) && !declared.has(name)) unresolved.push({ from, specifier, kind, line, reason: 'undeclared-package' });
    return;
  }
  base = base.split('?')[0].split('#')[0];
  if (base.startsWith('../')) { unresolved.push({ from, specifier, kind, line, reason: 'outside-repository' }); return; }
  const suffixes = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json', '.css'];
  let candidates = tree.has(base) ? [base] : [
    ...suffixes.map(ext => base + ext),
    ...suffixes.map(ext => base + '/index' + ext),
    ...(base.endsWith('.js') ? [base.slice(0, -3) + '.ts', base.slice(0, -3) + '.tsx'] : []),
  ].filter(candidate => tree.has(candidate));
  candidates = [...new Set(candidates)];
  if (candidates.length !== 1) {
    (candidates.length ? ambiguous : unresolved).push({ from, specifier, kind, line, candidates });
    return;
  }
  const target = candidates[0];
  edges.push({ from, specifier, to: target, kind, line, typeOnly });
  if (!blobs.has(target)) { unresolved.push({ from, specifier, to: target, reason: 'outside-proposed-delivery' }); return; }
  if (!seen.has(target)) todo.push(target);
}

while (todo.length) {
  const file = todo.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  const raw = blobs.get(file);
  if (!raw) throw Error('UNREAD_ROOT:' + file);
  const source = raw.toString();
  if (file.endsWith('.css')) {
    // Current CSS has literal imports/URLs only; report source rules separately.
    for (const match of source.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)) {
      add(file, match[1], 'css-import', source.slice(0, match.index).split('\n').length);
    }
    for (const match of source.matchAll(/url\(\s*["']?([^\s\)"']+)["']?\s*\)/g)) {
      add(file, match[1], 'css-url', source.slice(0, match.index).split('\n').length);
    }
    continue;
  }
  if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  if (ast.parseDiagnostics.length) throw Error('PARSE_DIAGNOSTIC:' + file);
  const lineOf = node => ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;
  const visit = node => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier
      && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const isImport = ts.isImportDeclaration(node);
      const typeOnly = isImport ? Boolean(node.importClause?.isTypeOnly) : Boolean(node.isTypeOnly);
      add(file, node.moduleSpecifier.text, isImport ? 'static-import' : 'static-export', lineOf(node), typeOnly);
      if (typeOnly) importsNoted.push({ file, line: lineOf(node), specifier: node.moduleSpecifier.text, kind: 'explicit-type-only' });
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
      add(file, node.argument.literal.text, 'type-import', lineOf(node), true);
      importsNoted.push({ file, line: lineOf(node), specifier: node.argument.literal.text, kind: 'import-type-expression' });
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) add(file, arg.text, 'dynamic-literal', lineOf(node));
      else computed.push({ file, line: lineOf(node), expression: node.getText(ast) });
    }
    if (ts.isCallExpression(node) && node.expression.getText(ast).startsWith('import.meta.glob')) {
      globCalls.push({ file, line: lineOf(node), expression: node.getText(ast) });
    }
    if (ts.isNewExpression(node) && node.expression.getText(ast) === 'URL' && node.arguments?.length > 1
      && node.arguments[1].getText(ast).includes('import.meta.url')) {
      assetConstructors.push({ file, line: lineOf(node), expression: node.getText(ast) });
      if (ts.isStringLiteralLike(node.arguments[0])) add(file, node.arguments[0].text, 'new-url-asset', lineOf(node));
      else computed.push({ file, line: lineOf(node), expression: node.getText(ast) });
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
}

const html = blobs.get('management.html').toString();
if (!/<script\s+type="module"\s+src="\/src\/management\.tsx"\s*>/.test(html)) throw Error('HTML_ENTRY_CHANGED');
const tailwind = blobs.get('src/styles/tailwind.css').toString();
if (!tailwind.includes("@import 'tailwindcss' source(none);")
  || !tailwind.includes("@source '../**/*.{js,ts,jsx,tsx}';")) throw Error('TAILWIND_SOURCE_CHANGED');
const builder = blobs.get('ops/designer-workspace/build-purchase-management.mjs').toString();
const builderBudgetImport = "await import(pathToFileURL(join(source, 'scripts/verify-bundle-budget.mjs')).href)";
if (!builder.includes(builderBudgetImport)) throw Error('BUILDER_BUDGET_IMPORT_CHANGED');
const reachable = [...seen].sort();
const sourceFiles = selected.filter(entry => entry.path.startsWith('src/')).map(entry => entry.path);
const report = {
  format: 'ido-review11-web-source-closure-audit-v1',
  sourceCommit: commit,
  auditScript: { path: __filename, sha256: digest(fs.readFileSync(__filename)) },
  parser: {
    name: 'TypeScript compiler API', version: ts.version, nodeVersion: process.version,
    compilerFileSha256: digest(fs.readFileSync(compilerPath)),
    method: 'git ls-tree -r -z and git cat-file --batch at the exact commit; AST walk without evaluation; explicit repository/Vite aliases and literal CSS import/URL scan',
    compilerLoadedFromInstalledLocalTooling: true,
    installedBuildDependenciesVerifiedAgainstLock: false,
  },
  entry: { html: 'management.html', module: 'src/management.tsx' },
  supportRoots: roots.filter(name => name !== 'src/management.tsx'),
  builder: {
    path: 'ops/designer-workspace/build-purchase-management.mjs',
    budgetImportExpression: builderBudgetImport,
    budgetImportTargetVerifiedPresent: true,
    usesFixedPublicEnvironment: true,
    dependencyPlacementConstraint: 'Builder source-membership verification includes every file under source. Do not install node_modules inside the verified source directory; separately verify the external tooling dependency environment and module resolution before an authorized build.',
  },
  aliases: { '@': 'src', 'figma:asset/': 'src/assets/' },
  policy: {
    typeOnlyImports: 'Included conservatively; explicit import type/export type and import-type expressions are recorded. Mixed type/value imports are followed as a whole.',
    dynamicImports: 'Follow literal string and no-substitution template arguments, including lazy route entries. Computed imports/globs are reported and prevent a complete result.',
    resolver: 'Exact path, then standard JS/TS/CSS/JSON extensions and index files. Ambiguous candidates are reported rather than guessed.',
    packageImports: 'Bare package names must be in committed dependencies/devDependencies/peerDependencies or Node builtins; package contents/exports are not executed or verified.',
  },
  counts: {
    proposedDeliveryFiles: selected.length,
    completeSrcTreeFiles: sourceFiles.length,
    reachableFiles: reachable.length,
    dynamicLiteralEdges: edges.filter(edge => edge.kind === 'dynamic-literal').length,
    clientFilesReachable: reachable.filter(name => name.startsWith('clients/')).length,
  },
  proposedDeliveryFiles: selected.map(entry => ({ path: entry.path, mode: entry.mode, gitBlob: entry.oid, bytes: blobs.get(entry.path).length, sha256: digest(blobs.get(entry.path)) })),
  reachableFiles: reachable,
  reachableClients: reachable.filter(name => name.startsWith('clients/')),
  reachableServerFiles: reachable.filter(name => name.startsWith('server/')),
  imports: edges,
  typeImports: importsNoted,
  externalPackages: [...external].sort(),
  externalURLs: [...remote.values()],
  cssFiles: reachable.filter(name => name.endsWith('.css')),
  localAssetFiles: reachable.filter(name => !/\.(?:[cm]?[jt]sx?|css|json)$/.test(name)),
  tailwind: {
    stylesheet: 'src/styles/tailwind.css', automaticDetection: false,
    explicitSource: '../**/*.{js,ts,jsx,tsx}',
    sourcePaths: sourceFiles.filter(name => /\.(?:js|ts|jsx|tsx)$/.test(name)),
    consequence: 'All matching src text contributes CSS candidates even when unreachable from management; preserve the full committed src tree.',
  },
  configurationInputs: exact,
  unresolved, ambiguous, computedImports: computed, globCalls, assetConstructors,
  sourceClosureCompleteUnderDocumentedRules: !unresolved.length && !ambiguous.length && !computed.length && !globCalls.length,
  buildPerformed: false, dependencyInstallationPerformed: false, networkAccessPerformed: false,
  limits: [
    'This is a source-closure audit, not a Vite build, TypeScript project build, bundle-budget pass, browser rendering test, or release acceptance.',
    'The full src tree is retained for Tailwind scanning. Unreachable modules are not required to resolve their own imports for this management build.',
    'tsconfig.app includes tests/unit and tests/setup.ts; tsconfig.node includes test/e2e tooling; root references server. This reduced build source is not asserted to support tsc -b.',
    'Google Fonts CSS remains an external browser-runtime dependency; its URL was recorded verbatim but not fetched or validated.',
    'The existing builder must be run from a separately verified dependency environment; no installed package/native binary or package export resolution was validated by this audit.',
    'Vite management mode has envDir=false and publicDir=false. This audit did not read environment files or include public-directory files.',
    'Literal CSS syntax and known Vite aliases were audited. This is not a general JavaScript evaluation or a universal asset/string reference resolver.',
  ],
};
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ sourceCommit: commit, reportPath, reportSha256: digest(fs.readFileSync(reportPath)), auditScriptSha256: report.auditScript.sha256, counts: report.counts, sourceClosureCompleteUnderDocumentedRules: report.sourceClosureCompleteUnderDocumentedRules, unresolved, ambiguous, computedImports: computed, globCalls }));
