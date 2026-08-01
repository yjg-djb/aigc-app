import { spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const projectRoot = resolve(process.cwd());
const databaseTypesPath = resolve(projectRoot, "src", "app", "types", "database.ts");
const supabaseCliEntry = resolve(
  projectRoot,
  "node_modules",
  "supabase",
  "dist",
  "supabase.js",
);

export function normalizeTypeSource(source) {
  return String(source).replace(/\r\n?/gu, "\n").trimEnd().concat("\n");
}

export function compareTypeSources(committedSource, generatedSource) {
  const committed = normalizeTypeSource(committedSource);
  const generated = normalizeTypeSource(generatedSource);

  if (committed === generated) {
    return {
      ok: true,
      code: "SUPABASE_TYPES_CURRENT",
      message: "Supabase 数据库类型与本地迁移一致。",
    };
  }

  return {
    ok: false,
    code: "SUPABASE_TYPES_DRIFT",
    message: "Supabase 数据库类型已落后于本地迁移，请运行 pnpm run generate:supabase-types 后提交更新。",
  };
}

export function generateLocalSupabaseTypes({
  cliEntry = supabaseCliEntry,
  cwd = projectRoot,
} = {}) {
  if (!existsSync(cliEntry)) {
    throw new Error("未找到项目固定版本的 Supabase CLI，请先执行 pnpm install --frozen-lockfile。");
  }

  const result = spawnSync(
    process.execPath,
    [
      cliEntry,
      "gen",
      "types",
      "--local",
      "--lang",
      "typescript",
      "--schema",
      "public",
    ],
    {
      cwd,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "未知错误").trim();
    throw new Error(
      `无法从本地 Supabase 生成类型。请先启动本地实例（pnpm exec supabase start）。${detail ? `\n${detail}` : ""}`,
    );
  }

  const generated = normalizeTypeSource(result.stdout);
  if (!generated.includes("export type Database")) {
    throw new Error("Supabase CLI 返回的内容不包含 Database 类型，已拒绝比较或覆盖文件。");
  }

  return generated;
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(projectRoot, "scripts", "verify-supabase-types.mjs");
}

if (isMainModule()) {
  try {
    const generated = generateLocalSupabaseTypes();
    if (process.argv.slice(2).includes("--write")) {
      writeFileSync(databaseTypesPath, generated, "utf8");
      console.log(JSON.stringify({
        ok: true,
        code: "SUPABASE_TYPES_WRITTEN",
        file: "src/app/types/database.ts",
      }, null, 2));
    } else {
      const committed = readFileSync(databaseTypesPath, "utf8");
      const result = compareTypeSources(committed, generated);
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
    }
  } catch (error) {
    console.error(JSON.stringify({
      ok: false,
      code: "SUPABASE_TYPE_CHECK_FAILED",
      message: error instanceof Error ? error.message : String(error),
    }, null, 2));
    process.exitCode = 1;
  }
}
