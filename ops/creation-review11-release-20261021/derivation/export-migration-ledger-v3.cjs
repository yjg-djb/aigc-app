"use strict";
/** Reproduce a public migration ledger from committed source only; never call migration actions. */
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");

const REPO = "C:/Users/pp/Documents/Codex/ido-claude-full-20261013";
const SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c";
const OLD = "185e140a586dbfd07561ea8b4ee8efc74b1aa9fb";
const ENTRY = "server/candidates/designer-order-intents-migrations.ts";
const PARSER = "C:/Users/pp/.codex/worktrees/f53f/app-ui-opt/node_modules/.pnpm/typescript@6.0.3/node_modules/typescript/lib/typescript.js";
const ts = require(PARSER);
const output = path.resolve(process.argv[2] || __dirname);
const evidencePath = path.join(output, "database-ledger-evidence.json");
const sha = (raw) => crypto.createHash("sha256").update(raw).digest("hex");
const canonical = (v) => JSON.stringify(v);
const pin = (raw) => ({ bytes: raw.length, sha256: sha(raw) });
function requireOk(ok, code) { if (!ok) throw new Error(code); }
function safe(name) {
  requireOk(typeof name === "string" && /^server\/[A-Za-z0-9_./-]+\.(ts|sql)$/.test(name)
    && path.posix.normalize(name) === name && !name.split("/").includes("..")
    && !name.toLowerCase().includes("bootstrap"), "LEDGER_PATH_REFUSED");
  return name;
}
function blob(commit, name) {
  safe(name);
  return cp.execFileSync("git", ["show", commit + ":" + name],
    { cwd: REPO, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
}
function resolve(from, request) {
  requireOk(request.startsWith(".") && !request.includes("\\") && !request.includes("?")
    && !request.includes("#"), "LEDGER_IMPORT_REFUSED");
  return safe(path.posix.normalize(path.posix.join(path.posix.dirname(from), request)));
}
function importTypeOnly(statement) {
  if (statement.isTypeOnly || statement.importClause?.isTypeOnly) return true;
  const clause = statement.importClause;
  return Boolean(clause && !clause.name && clause.namedBindings
    && ts.isNamedImports(clause.namedBindings)
    && clause.namedBindings.elements.length
    && clause.namedBindings.elements.every((element) => element.isTypeOnly));
}
function inspectSource(name, raw) {
  const text = raw.toString("utf8");
  requireOk(Buffer.from(text).equals(raw), "LEDGER_SOURCE_UTF8");
  const ast = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  requireOk(ast.parseDiagnostics.length === 0, "LEDGER_SOURCE_PARSE");
  const imports = [], resources = [], calls = new Set(), constructors = new Set();
  for (const statement of ast.statements) {
    if ((ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
        && statement.moduleSpecifier) {
      requireOk(ts.isStringLiteral(statement.moduleSpecifier), "LEDGER_IMPORT_LITERAL");
      const request = statement.moduleSpecifier.text;
      const typeOnly = importTypeOnly(statement);
      const target = request.startsWith(".") ? resolve(name, request) : request;
      requireOk(target.startsWith("server/") || ["node:crypto", "node:fs", "node:http"].includes(target),
        "LEDGER_EXTERNAL_IMPORT");
      if (target === "node:fs") {
        requireOk(statement.importClause && ts.isNamedImports(statement.importClause.namedBindings)
          && statement.importClause.namedBindings.elements.every((x) =>
            !x.propertyName && x.name.text === "readFileSync"), "LEDGER_FS_IMPORT");
      }
      imports.push({ request, target, typeOnly });
    }
    requireOk(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
      || ts.isVariableStatement(statement) || ts.isFunctionDeclaration(statement)
      || ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)
      || ts.isClassDeclaration(statement), "LEDGER_TOPLEVEL_STATEMENT");
    function topVisit(node) {
      if (ts.isFunctionLike(node)) {
        // Arrow callbacks immediately passed to a pure array operation execute at import time.
        if (ts.isArrowFunction(node) && ts.isCallExpression(node.parent)) topVisit(node.body);
        return;
      }
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        let label;
        if (ts.isIdentifier(expr)) {
          label = expr.text;
          requireOk(["createHash", "readFileSync"].includes(label), "LEDGER_TOPLEVEL_CALL");
        } else if (ts.isPropertyAccessExpression(expr)) {
          label = expr.name.text;
          requireOk(["freeze", "ceil", "update", "digest", "replaceAll", "map", "join", "slice", "sort"].includes(label),
            "LEDGER_TOPLEVEL_METHOD");
          if (label === "freeze") requireOk(expr.expression.getText(ast) === "Object", "LEDGER_FREEZE");
          if (label === "ceil") requireOk(expr.expression.getText(ast) === "Math", "LEDGER_MATH");
        } else throw new Error("LEDGER_TOPLEVEL_CALL_FORM");
        calls.add(label);
      }
      if (ts.isNewExpression(node)) {
        requireOk(ts.isIdentifier(node.expression) || node.expression.getText(ast) === "Intl.Segmenter", "LEDGER_TOPLEVEL_NEW");
        const kind = node.expression.getText(ast);
        requireOk(["URL", "Set", "Map", "RegExp", "Intl.Segmenter"].includes(kind), "LEDGER_TOPLEVEL_NEW");
        constructors.add(kind);
        if (kind === "URL") {
          const args = node.arguments;
          requireOk(args?.length === 2 && ts.isStringLiteral(args[0])
            && args[1].getText(ast) === "import.meta.url"
            && args[0].text.startsWith(".") && args[0].text.endsWith(".sql")
            && ts.isCallExpression(node.parent)
            && node.parent.expression.getText(ast) === "readFileSync"
            && node.parent.arguments.length === 2
            && ts.isStringLiteral(node.parent.arguments[1])
            && node.parent.arguments[1].text === "utf8", "LEDGER_SQL_RESOURCE");
          resources.push(resolve(name, args[0].text));
        }
      }
      if (ts.isClassStaticBlockDeclaration(node)) throw new Error("LEDGER_STATIC_BLOCK");
      ts.forEachChild(node, topVisit);
    }
    if (!ts.isFunctionDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)
        && !ts.isInterfaceDeclaration(statement) && !ts.isImportDeclaration(statement)) topVisit(statement);
  }
  function allVisit(node) {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      throw new Error("LEDGER_DYNAMIC_IMPORT");
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
        && ["require", "eval", "Function", "fetch", "setTimeout", "setInterval"].includes(node.expression.text))
      throw new Error("LEDGER_DYNAMIC_CAPABILITY");
    if (ts.isIdentifier(node) && ["globalThis", "WebSocket"].includes(node.text))
      throw new Error("LEDGER_GLOBAL_CAPABILITY");
    if (ts.isPropertyAccessExpression(node) && node.expression.getText(ast) === "process"
        && ["env","argv","mainModule","binding","getBuiltinModule","stdin","stdout","stderr","exit"].includes(node.name.text))
      throw new Error("LEDGER_PROCESS_CAPABILITY");
    ts.forEachChild(node, allVisit);
  }
  allVisit(ast);
  return { imports, resources, topLevelCalls: [...calls].sort(), topLevelConstructors: [...constructors].sort() };
}
function collect(commit) {
  const sources = new Map(), analysis = {}, resourceNames = new Set(), pending = [ENTRY];
  while (pending.length) {
    const name = pending.pop();
    if (sources.has(name)) continue;
    requireOk(sources.size < 200, "LEDGER_CLOSURE_LIMIT");
    const raw = blob(commit, name);
    sources.set(name, raw);
    const detail = inspectSource(name, raw);
    analysis[name] = detail;
    for (const item of detail.imports) if (item.target.startsWith("server/")) pending.push(item.target);
    for (const name of detail.resources) resourceNames.add(name);
  }
  for (const name of [...resourceNames].sort()) sources.set(name, blob(commit, name));
  const runtime = new Set(), work = [ENTRY], runtimeBuiltins = new Set();
  while (work.length) {
    const name = work.pop();
    if (runtime.has(name)) continue;
    runtime.add(name);
    for (const item of analysis[name].imports) if (!item.typeOnly) {
      if (item.target.startsWith("server/")) work.push(item.target);
      else runtimeBuiltins.add(item.target);
    }
  }
  requireOk([...runtimeBuiltins].every((n) => ["node:crypto", "node:fs"].includes(n)),
    "LEDGER_RUNTIME_BUILTIN");
  const sourcePins = Object.fromEntries([...sources].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, raw]) => [name, { ...pin(raw), kind: name.endsWith(".sql") ? "sql-resource" : "typescript" }]));
  return { commit, sources, analysis, runtime: [...runtime].sort(), runtimeBuiltins: [...runtimeBuiltins].sort(),
    resourceNames: [...resourceNames].sort(), sourcePins };
}
function writeNew(name, raw) {
  fs.mkdirSync(path.dirname(name), { recursive: true });
  fs.writeFileSync(name, raw, { flag: "wx" });
}
function harness(config) {
  return [
    'import { registerHooks } from "node:module";',
    'import { readFileSync as originalRead, realpathSync } from "node:fs";',
    'import { createHash } from "node:crypto";',
    'import { fileURLToPath, pathToFileURL } from "node:url";',
    'import path from "node:path";',
    'const config = ' + JSON.stringify(config) + ';',
    'const sha = b => createHash("sha256").update(b).digest("hex");',
    'const loaded = new Set(), sqlReads = new Set();',
    'const urls = new Map(Object.keys(config.pins).map(n => [pathToFileURL(path.join(config.root,n)).href,n]));',
    'const sql = new Set(config.resources);',
    'const key = Symbol.for("ido.migration-ledger.readonly-sql");',
    'globalThis[key] = function readFileSync(url, encoding) {',
    '  if (!(url instanceof URL) || encoding !== "utf8") throw new Error("LEDGER_SQL_READ_REFUSED");',
    '  const name = urls.get(url.href);',
    '  if (!name || !sql.has(name)) throw new Error("LEDGER_SQL_READ_REFUSED");',
    '  const file = fileURLToPath(url);',
    '  if (realpathSync(file) !== file) throw new Error("LEDGER_SQL_LINK");',
    '  const raw = originalRead(file);',
    '  if (raw.length !== config.pins[name].bytes || sha(raw) !== config.pins[name].sha256) throw new Error("LEDGER_SQL_CHANGED");',
    '  sqlReads.add(name); return raw.toString("utf8");',
    '};',
    'globalThis.fetch = () => { throw new Error("LEDGER_NETWORK_REFUSED"); };',
    'globalThis.WebSocket = class { constructor() { throw new Error("LEDGER_NETWORK_REFUSED"); } };',
    'registerHooks({',
    '  resolve(specifier, context, next) {',
    '    const parentName = urls.get(context.parentURL);',
    '    const edge = parentName && config.analysis[parentName].imports.find(i => !i.typeOnly && i.request === specifier);',
    '    if (specifier === config.entryURL && context.parentURL === import.meta.url) return {url:specifier,shortCircuit:true};',
    '    if (!edge) throw new Error("LEDGER_UNDECLARED_IMPORT");',
    '    if (specifier === "node:fs") return {url:"ledger-fs:readonly",shortCircuit:true};',
    '    if (specifier === "node:crypto") return next(specifier,context);',
    '    if (!edge.target.startsWith("server/")) throw new Error("LEDGER_EXTERNAL_IMPORT");',
    '    return {url:pathToFileURL(path.join(config.root,edge.target)).href,shortCircuit:true};',
    '  },',
    '  load(url, context, next) {',
    '    if (url === "ledger-fs:readonly") return {format:"module",shortCircuit:true,source:\'export const readFileSync=globalThis[Symbol.for("ido.migration-ledger.readonly-sql")];\'};',
    '    if (url === "node:crypto") return next(url,context);',
    '    const name = urls.get(url);',
    '    if (!name || !config.runtime.includes(name)) throw new Error("LEDGER_MODULE_REFUSED");',
    '    const file = fileURLToPath(url);',
    '    if (realpathSync(file) !== file) throw new Error("LEDGER_MODULE_LINK");',
    '    const raw = originalRead(file);',
    '    if (raw.length !== config.pins[name].bytes || sha(raw) !== config.pins[name].sha256) throw new Error("LEDGER_MODULE_CHANGED");',
    '    loaded.add(name);',
    '    return {format:"module-typescript",source:raw,shortCircuit:true};',
    '  }',
    '});',
    'const imported = await import(config.entryURL);',
    'const migrations = imported.designerOrderIntentsMigrations;',
    'if (!Array.isArray(migrations) || !Object.isFrozen(migrations)) throw new Error("LEDGER_EXPORT");',
    'const ledger = migrations.map(row => {',
    '  if (typeof row.id!=="string" || !/^\\d{4}_[a-z0-9_]+$/.test(row.id) || !/^[a-f0-9]{64}$/.test(row.checksum)) throw new Error("LEDGER_ROW");',
    '  return {id:row.id,checksum:row.checksum};',
    '});',
    'if (new Set(ledger.map(x=>x.id)).size!==ledger.length || ledger.at(-1).id!=="0138_designer_order_intents") throw new Error("LEDGER_HEAD");',
    'if (JSON.stringify([...loaded].sort())!==JSON.stringify(config.runtime) || JSON.stringify([...sqlReads].sort())!==JSON.stringify(config.resources)) throw new Error("LEDGER_EXECUTION_CLOSURE");',
    'process.stdout.write(JSON.stringify({ledger,loadedModules:[...loaded].sort(),sqlReads:[...sqlReads].sort(),nodeVersion:process.version})+"\\n");',
    '',
  ].join("\n");
}
function runClosure(collected) {
  const root = path.join(output, "source-" + collected.commit);
  requireOk(!fs.existsSync(root), "LEDGER_SCRATCH_EXISTS");
  fs.mkdirSync(root, { recursive: false });
  for (const [name, raw] of collected.sources) writeNew(path.join(root, name), raw);
  writeNew(path.join(root, "package.json"), '{"type":"module"}\n');
  const config = { root, entryURL: pathToFileURL(path.join(root, ENTRY)).href, pins: collected.sourcePins,
    resources: collected.resourceNames, runtime: collected.runtime, analysis: collected.analysis };
  const runner = path.join(root, "read-ledger.mjs"), runnerSource = harness(config);
  writeNew(runner, runnerSource);
  const args = ["--permission", "--allow-fs-read=" + root, "--disable-warning=ExperimentalWarning", runner];
  const env = { SystemRoot: process.env.SystemRoot || "C:\\Windows", WINDIR: process.env.WINDIR || "C:\\Windows" };
  const result = cp.spawnSync(process.execPath, args, { cwd: root, env, encoding: "utf8", timeout: 30000,
    maxBuffer: 1024 * 1024, windowsHide: true });
  if (result.status !== 0) throw new Error("LEDGER_CHILD_FAILED " + (result.stderr || result.error?.message || "").slice(0,3000));
  const value = JSON.parse(result.stdout);
  for (const [name, raw] of collected.sources) assert.deepEqual(fs.readFileSync(path.join(root, name)), raw);
  return { ...value, runner: { ...pin(Buffer.from(runnerSource)), path: path.relative(output,runner).replaceAll("\\","/") },
    invocation: [process.execPath, ...args] };
}
requireOk(!fs.existsSync(evidencePath), "LEDGER_EVIDENCE_EXISTS");
fs.mkdirSync(output, { recursive: true });
requireOk(!fs.existsSync(path.join(output, "source-" + SOURCE)) && !fs.existsSync(path.join(output, "source-" + OLD)), "LEDGER_SCRATCH_EXISTS");
const current = collect(SOURCE), previous = collect(OLD);
const currentResult = runClosure(current), previousResult = runClosure(previous);
assert.deepEqual(currentResult.ledger, previousResult.ledger);
const changedSources = Object.keys(current.sourcePins).filter(n =>
  !previous.sourcePins[n] || canonical(current.sourcePins[n]) !== canonical(previous.sourcePins[n]));
const report = {
  format: "ido-review11-committed-migration-ledger-evidence-v1",
  sourceCommit: SOURCE, entry: ENTRY, exportName: "designerOrderIntentsMigrations",
  count: currentResult.ledger.length, head: currentResult.ledger.at(-1).id,
  ledger: currentResult.ledger, ledgerCanonicalSha256: sha(Buffer.from(canonical(currentResult.ledger))),
  sourcePins: current.sourcePins,
  closure: { staticTypeScriptModules: Object.keys(current.analysis).length, runtimeModules: current.runtime.length,
    sqlResources: current.resourceNames, runtimeBuiltins: current.runtimeBuiltins,
    imports: current.analysis, loadedModules: currentResult.loadedModules, sqlReadPaths: currentResult.sqlReads },
  oldApiComparison: { sourceCommit: OLD, count: previousResult.ledger.length, head: previousResult.ledger.at(-1).id,
    ledger: previousResult.ledger, ledgerCanonicalSha256: sha(Buffer.from(canonical(previousResult.ledger))),
    identicalIdChecksumSequence: true, sourcePins: previous.sourcePins, changedSourcePaths: changedSources,
    staticTypeScriptModules: Object.keys(previous.analysis).length, runtimeModules: previous.runtime.length,
    loadedModules: previousResult.loadedModules, sqlReadPaths: previousResult.sqlReads },
  execution: { nodeVersion: currentResult.nodeVersion, nodeExecutable: process.execPath,
    nodeExecutablePin: pin(fs.readFileSync(process.execPath)), typescriptParserVersion: ts.version,
    typescriptParser: PARSER, typescriptParserPin: pin(fs.readFileSync(PARSER)),
    exporter: { path: path.basename(__filename), ...pin(fs.readFileSync(__filename)) },
    current: { command: currentResult.invocation, harness: currentResult.runner },
    previous: { command: previousResult.invocation, harness: previousResult.runner },
    nodeTypeScriptSupport: "Native module-typescript loading; exact committed TS bytes supplied by pinned loader.",
    moduleBytesRewritten: false,
    bootstrapLoaded: false, installInitializeOrUpCalled: false, databaseConnections: 0,
    databaseWrites: 0, networkCalls: 0, downloadedDependencies: 0, imageBuilds: 0 },
  boundaries: [
    "All source and literal relative SQL resources came from git show at the two explicit commits; no worktree source was copied.",
    "node:fs was replaced by an adapter exposing only readFileSync for the six exact exported SQL URLs, with byte pins verified; other runtime imports are restricted to the static closure and node:crypto.",
    "Type-only imports were exported and pinned, but erased by Node and not treated as runtime imports. node:http appears only in a type-only declaration and was not loaded.",
    "Only the array of id/checksum values was read. Migration installer, schema initializer, up functions, bootstrap and database APIs were not invoked.",
    "This proves committed source ledger equivalence, not the currently installed database ledger, catalog ownership/RLS/grants or data compatibility.",
    "The Node permission flag restricts filesystem reads to each isolated public export and grants no write/child/worker permission; this report does not claim an operating-system network sandbox.",
  ],
};
const bytes = Buffer.from(JSON.stringify(report, null, 2) + "\n");
writeNew(evidencePath, bytes);
console.log(JSON.stringify({ file: evidencePath, ...pin(bytes), count:report.count,head:report.head,
  ledgerCanonicalSha256:report.ledgerCanonicalSha256,sourceFiles:Object.keys(report.sourcePins).length,
  staticModules:report.closure.staticTypeScriptModules,runtimeModules:report.closure.runtimeModules,
  sqlResources:report.closure.sqlResources.length,identical:true,changedSourcePaths:changedSources }));
