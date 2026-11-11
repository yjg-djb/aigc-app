import { readFileSync, writeFileSync } from "node:fs";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyDaily30, planDaily30, TARGET_DATABASE } from "./daily30.ts";

/** DATABASE_URL is supplied through the existing protected runtime environment, never command arguments/output. */
async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode !== "plan" && mode !== "apply") throw Error("DAILY30_USAGE: plan --actor UUID --operation UUID --reason TEXT --out FILE | apply --plan FILE");
  const options = new Map<string, string>();
  for (let n = 0; n < args.length; n += 2) {
    const key = args[n], value = args[n + 1];
    if (!key || !value || options.has(key)) throw Error("DAILY30_ARGUMENT_INVALID");
    options.set(key, value);
  }
  const wanted = mode === "plan" ? ["--actor", "--operation", "--reason", "--out"] : ["--plan"];
  if (options.size !== wanted.length || wanted.some(key => !options.has(key))) throw Error("DAILY30_ARGUMENT_INVALID");
  const connection = process.env.DATABASE_URL;
  if (!connection) throw Error("DAILY30_DATABASE_ENV_REQUIRED");
  const url = new URL(connection);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || decodeURIComponent(url.pathname) !== `/${TARGET_DATABASE}`) throw Error("DAILY30_DATABASE_MISMATCH");
  let input: unknown;
  if (mode === "apply") {
    const bytes = readFileSync(options.get("--plan")!);
    if (bytes.length > 32768) throw Error("DAILY30_PLAN_TOO_LARGE");
    const content = bytes.toString("utf8").replaceAll("\r\n", "\n"); input = JSON.parse(content);
    // The plan is a machine-generated review artifact. Reject duplicate keys and hand-reformatted files.
    if (content !== JSON.stringify(input, null, 2) + "\n") throw Error("DAILY30_PLAN_FILE_CHANGED");
  }
  const db = createPostgresDatabase({ connectionString: connection, applicationName: "ido-daily30-launch-plan-v1", maxConnections: 1 });
  try {
    if (mode === "plan") {
      const plan = await planDaily30(db, options.get("--actor")!, options.get("--operation")!, options.get("--reason")!);
      writeFileSync(options.get("--out")!, JSON.stringify(plan, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      process.stdout.write(JSON.stringify({ status: "daily30-plan-created-not-applied", planSha256: plan.planSha256, plan }, null, 2) + "\n");
    } else process.stdout.write(JSON.stringify({ status: "daily30-policy-published", ...await applyDaily30(db, input) }, null, 2) + "\n");
  } finally { await db.close(); }
}
main().catch(error => {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : String(error?.message ?? "");
  process.stderr.write(JSON.stringify({ status: "daily30-refused", code: /^[A-Z0-9_]{1,100}$/u.test(code) ? code : "DAILY30_OPERATION_FAILED" }) + "\n");
  process.exitCode = 1;
});
