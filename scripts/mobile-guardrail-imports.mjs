import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Parse syntax instead of matching source text: comments and strings are not imports,
// while side-effect imports, re-exports and TypeScript import types still cross boundaries.
export function sourceImports(source, file) {
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const specifiers = new Set();
  let computed = false;
  function add(argument) {
    if (argument && ts.isStringLiteralLike(argument)) specifiers.add(argument.text);
    else computed = true;
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) add(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  return { specifiers, computed, parseFailed: syntax.parseDiagnostics.length > 0 };
}

export function isWithin(directory, target) {
  const relative = path.relative(directory, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

// Registry/policy paths are portable paths relative to mobileRoot, not expressions
// which may normalize out of an isolated directory on another operating system.
export function configuredPath(mobileRoot, value) {
  if (typeof value !== "string" || !value || /[\\:]/.test(value) || [...value].some(character => character.charCodeAt(0) < 32)
    || path.posix.isAbsolute(value) || path.win32.isAbsolute(value)
    || value.split("/").some(part => !part || part === "." || part === "..")) return null;
  return path.resolve(mobileRoot, value);
}

export function createImportResolver(mobileRoot) {
  const defaults = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowJs: true };
  const configPath = path.join(mobileRoot, "tsconfig.json");
  let options = defaults;
  if (ts.sys.fileExists(configPath)) {
    const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
      ...ts.sys,
      // Only compiler options/extends are needed; do not inventory an entire spike tree.
      readDirectory: () => [],
      onUnRecoverableConfigFileDiagnostic: () => { throw new Error("移动端 tsconfig 无法读取，不能验证导入边界"); },
    });
    if (!parsed || parsed.errors.some(error => error.code !== 18003)) {
      throw new Error("移动端 tsconfig 无法解析，不能验证导入边界");
    }
    options = { ...defaults, ...parsed.options };
  }
  return (specifier, file) => {
    const targets = new Set();
    if (specifier.startsWith(".")) targets.add(path.resolve(path.dirname(file), specifier));
    else if (path.isAbsolute(specifier)) targets.add(path.resolve(specifier));
    else if (specifier.startsWith("file:")) targets.add(fileURLToPath(specifier));
    const resolved = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule;
    if (resolved) targets.add(path.resolve(resolved.resolvedFileName));
    return targets;
  };
}
