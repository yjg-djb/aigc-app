// @vitest-environment node
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const temporaryRoot = path.join(repository, ".tmp", "mobile-guardrails-fixtures");
const fixtures: string[] = [];
const environment = Object.fromEntries(["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE"]
  .flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]!]]));

function write(directory: string, relative: string, content: string) {
  const target = path.resolve(directory, relative);
  const within = path.relative(directory, target);
  if (path.isAbsolute(within) || within === ".." || within.startsWith(`..${path.sep}`)) throw new Error("Fixture path escaped");
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function fixture(options: { spikeRoot?: string; ownedModulePath?: string; status?: string } = {}) {
  mkdirSync(temporaryRoot, { recursive: true });
  const directory = mkdtempSync(path.join(temporaryRoot, "case-"));
  fixtures.push(directory);
  mkdirSync(path.join(directory, "scripts"));
  for (const file of ["check-mobile-guardrails.mjs", "mobile-guardrail-imports.mjs", "mobile-alipay-candidate-admission.mjs", "mobile-video-candidate-admission.mjs", "mobile-materials-candidate-admission.mjs", "mobile-voice-candidate-admission.mjs"]) {
    copyFileSync(path.join(repository, "scripts", file), path.join(directory, "scripts", file));
  }
  const spikeRoot = options.spikeRoot ?? "spikes";
  write(directory, "config/mobile-architecture-policy.json", JSON.stringify({
    schemaVersion: 1, decision: "react-native-expo-development-build", mobileRoot: "apps/mobile",
    sdkRegistry: "config/mobile-sdk-registry.json", requiredDependencies: [], forbiddenDependencies: [],
    nativeDependencyPatterns: ["^react-native"], allowedRegistryStatuses: ["spike-required", "approved"],
    requiredCapabilityCards: ["navigation"], sourceRoots: ["app", "src", "modules", "plugins"],
    nativeAdapterRoot: "src/platform", ownedModuleRoot: "modules", spikeRoot,
    networkClientRoots: ["src/shared/api"], mobileSourceReviewLines: 500, mobileSourceHardLimit: 900,
  }));
  write(directory, "config/mobile-sdk-registry.json", JSON.stringify({
    schemaVersion: 1,
    packages: [{ name: "react-native-example", status: "approved", directImportAllowed: false }],
    capabilities: [{ id: "navigation", status: options.status ?? "spike-required",
      ownedModulePath: options.ownedModulePath ?? `${spikeRoot}/navigation`, requiredEvidence: ["real-device"],
      officialDocs: ["https://example.invalid/official-fixture"], fallback: "disabled", reviewTriggers: ["version-change"] }],
  }));
  write(directory, "apps/mobile/package.json", JSON.stringify({ name: "guardrail-fixture", private: true }));
  return {
    directory,
    mobile: path.join(directory, "apps/mobile"),
    source: (relative: string, content: string) => write(directory, `apps/mobile/${relative}`, content),
    run: () => {
      // Execute the real CLI in a minimal repository, without package managers or
      // services. TypeScript resolves from this repository's existing dependencies.
      const result = spawnSync(process.execPath, [path.join(directory, "scripts/check-mobile-guardrails.mjs")], {
        cwd: directory, env: environment, encoding: "utf8", timeout: 20_000, maxBuffer: 1024 * 1024, windowsHide: true,
      });
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      return { code: result.status, output: result.stdout + result.stderr };
    },
  };
}

afterEach(() => {
  for (const directory of fixtures.splice(0)) {
    // Only remove a freshly generated direct child of the dedicated fixture root.
    const resolved = path.resolve(directory);
    if (path.dirname(resolved) !== temporaryRoot || !path.basename(resolved).startsWith("case-")) {
      throw new Error("Refusing to remove an unowned fixture directory");
    }
    rmSync(resolved, { recursive: true, force: true });
    expect(existsSync(resolved)).toBe(false);
  }
});

describe("mobile guardrails CLI isolates registered spikes", () => {
  it.each(["spikes", "experiments/native", "src/spikes"])("allows an unapproved capability only inside configured %s", spikeRoot => {
    const repo = fixture({ spikeRoot });
    repo.source(`${spikeRoot}/navigation/index.ts`, 'import "react-native-example"; fetch("isolated-spike");');
    expect(repo.run()).toMatchObject({ code: 0, output: expect.stringContaining("移动端架构门禁通过") });
  });

  it.each(["modules/navigation", "src/platform/navigation", "spikes-extra/navigation"])("rejects unapproved production path %s", ownedModulePath => {
    const repo = fixture({ ownedModulePath });
    repo.source(`${ownedModulePath}/index.ts`, "export const navigation = true;");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("能力 navigation 尚未 approved") });
  });

  it("keeps an approved production capability valid", () => {
    const repo = fixture({ ownedModulePath: "modules/navigation", status: "approved" });
    repo.source("modules/navigation/index.ts", "export const navigation = true;");
    expect(repo.run().code).toBe(0);
  });

  it("rejects a local native module directory that no capability owns, even native-only files", () => {
    const repo = fixture({ ownedModulePath: "modules/navigation", status: "approved" });
    repo.source("modules/navigation/index.ts", "export const navigation = true;");
    repo.source("modules/payment-bypass/android/src/main/java/Bypass.kt", "package bypass");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("modules/payment-bypass 未登记为任何 SDK 能力的自有模块") });
  });

  it("rejects an unapproved Android-owned module without its exact candidate admission", () => {
    const repo = fixture({ ownedModulePath: "spikes/navigation" });
    const registryFile = path.join(repo.directory, "config/mobile-sdk-registry.json");
    const registry = JSON.parse(readFileSync(registryFile, "utf8"));
    registry.capabilities[0].androidOwnedModulePath = "modules/navigation-android";
    writeFileSync(registryFile, JSON.stringify(registry));
    repo.source("modules/navigation-android/android/build.gradle", "plugins {}");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("modules/navigation-android 已进入生产移动端，但能力 navigation 尚未 approved") });
  });

  it.each(["spikes/../modules/navigation", "../mobile/spikes/navigation", "spikes\\..\\modules\\navigation", "C:/spikes/navigation", "/spikes/navigation"])(
    "rejects ambiguous or escaping registry path %s", ownedModulePath => {
      const repo = fixture({ ownedModulePath });
      repo.source("modules/navigation/index.ts", "export {};");
      repo.source("spikes/navigation/index.ts", "export {};");
      expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("ownedModulePath 必须为不含逃逸段") });
    });

  it.each(["../spikes", "spikes/../modules"])("rejects escaping policy spikeRoot %s", spikeRoot => {
    const repo = fixture({ spikeRoot, ownedModulePath: "modules/navigation" });
    repo.source("modules/navigation/index.ts", "export {};");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("policy spikeRoot 必须为不含逃逸段") });
  });

  it("does not exempt a production module junctioned into the spike tree", () => {
    const repo = fixture();
    repo.source("modules/actual/index.ts", "export {};");
    mkdirSync(path.join(repo.mobile, "spikes"));
    symlinkSync(path.join(repo.mobile, "modules/actual"), path.join(repo.mobile, "spikes/navigation"), "junction");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("能力 navigation 尚未 approved") });
  });

  it("does not allow the configured spike root to alias production modules", () => {
    const repo = fixture();
    repo.source("modules/navigation/index.ts", "export {};");
    symlinkSync(path.join(repo.mobile, "modules"), path.join(repo.mobile, "spikes"), "junction");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("隔离 spike 根目录不得通过链接改指其他目录") });
  });

  it("does not exempt a production ownedModulePath merely because it points into a spike", () => {
    const repo = fixture({ ownedModulePath: "modules/navigation" });
    repo.source("spikes/navigation/index.ts", "export {};");
    mkdirSync(path.join(repo.mobile, "modules"));
    symlinkSync(path.join(repo.mobile, "spikes/navigation"), path.join(repo.mobile, "modules/navigation"), "junction");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("能力 navigation 尚未 approved") });
  });
});

describe("mobile guardrails CLI excludes spikes from the application import graph", () => {
  it.each([
    ["App.tsx", 'import { navigation } from "./spikes/navigation";'],
    ["App.native.tsx", 'export * from "./spikes/navigation";'],
    ["index.ts", 'export { navigation } from "./spikes/navigation";'],
    ["index.js", 'import /* a comment */ "./spikes/navigation";'],
    ["index.cjs", 'require("./spikes/navigation");'],
    ["src/feature.ts", 'import "../spikes/navigation";'],
    ["app/index.tsx", 'export * from "../spikes/navigation";'],
    ["modules/index.ts", 'import("../spikes/navigation");'],
    ["plugins/index.mjs", 'import(`../spikes/navigation`);'],
    ["App.tsx", 'import Navigation = require("./spikes/navigation");'],
    ["App.tsx", 'type Navigation = import("./spikes/navigation").Navigation;'],
    ["App.tsx", 'import "./src/../spikes/navigation";'],
    ["App.tsx", 'import "./spik\\u0065s/navigation";'],
  ])("rejects actual imports/re-exports in %s: %s", (entry, source) => {
    const repo = fixture();
    repo.source("spikes/navigation/index.ts", "export const navigation = true;");
    repo.source(entry, source);
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("不得导入或重导出隔离 spike") });
  });

  it("uses configured spikeRoot for import boundaries", () => {
    const repo = fixture({ spikeRoot: "experiments/native" });
    repo.source("experiments/native/navigation/index.ts", "export {};");
    repo.source("App.tsx", 'import "./experiments/native/navigation";');
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("不得导入或重导出隔离 spike") });
  });

  it("follows a local barrel outside sourceRoots from the App entry", () => {
    const repo = fixture();
    repo.source("spikes/navigation/index.ts", "export const navigation = true;");
    repo.source("App.tsx", 'import "./bootstrap";');
    repo.source("bootstrap.ts", 'export * from "./spikes/navigation";');
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("bootstrap.ts 不得导入或重导出隔离 spike") });
  });

  it("terminates a local import cycle through a directory junction", () => {
    const repo = fixture();
    repo.source("App.tsx", 'import "./bootstrap";');
    repo.source("bootstrap.ts", 'import "./cycle/bootstrap.ts";');
    symlinkSync(repo.mobile, path.join(repo.mobile, "cycle"), "junction");
    expect(repo.run().code).toBe(0);
  });

  it("resolves a declared TypeScript path alias into the spike tree", () => {
    const repo = fixture();
    repo.source("spikes/navigation/index.ts", "export const navigation = true;");
    repo.source("tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@navigation/*": ["./spikes/navigation/*"] } } }));
    repo.source("App.tsx", 'import "@navigation/index";');
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("不得导入或重导出隔离 spike") });
  });

  it("rejects a production directory junction into an isolated spike", () => {
    const repo = fixture();
    repo.source("spikes/navigation/index.ts", "export const navigation = true;");
    mkdirSync(path.join(repo.mobile, "src/platform"), { recursive: true });
    symlinkSync(path.join(repo.mobile, "spikes/navigation"), path.join(repo.mobile, "src/platform/navigation"), "junction");
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("生产源码路径指向隔离 spike") });
  });

  it("rejects an entry import through a root-level junction into a spike", () => {
    const repo = fixture();
    repo.source("spikes/navigation/index.ts", "export const navigation = true;");
    symlinkSync(path.join(repo.mobile, "spikes/navigation"), path.join(repo.mobile, "navigation-alias"), "junction");
    repo.source("App.tsx", 'import "./navigation-alias";');
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("不得导入或重导出隔离 spike") });
  });

  it.each(['import("./spikes/" + name);', "require(moduleName);"])("refuses a computed import that cannot prove isolation: %s", source => {
    const repo = fixture();
    repo.source("App.tsx", source);
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("无法静态验证导入边界") });
  });

  it("does not confuse comments, quoted examples or a sibling prefix with spike imports", () => {
    const repo = fixture();
    repo.source("spikes/navigation/index.ts", "export {};");
    repo.source("spikes-extra/example.ts", "export {};");
    repo.source("App.tsx", [
      '// import "./spikes/navigation";',
      '/* export * from "./spikes/navigation"; */',
      'const example = \'require("./spikes/navigation")\';',
      'import "./spikes-extra/example";',
    ].join("\n"));
    expect(repo.run().code).toBe(0);
  });

  it("still applies native adapter restrictions to side-effect imports in the App entry", () => {
    const repo = fixture();
    repo.source("App.tsx", 'import "react-native-example";');
    expect(repo.run()).toMatchObject({ code: 1, output: expect.stringContaining("不得直接导入 react-native-example") });
  });
});
