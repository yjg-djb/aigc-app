import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.argv.length !== 3) throw Error("AI_EDGE_BUILD_ARGUMENT_INVALID");
const output = resolve(process.argv[2]);
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const result = await build({ entryPoints: [fileURLToPath(new URL("./edge.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", target: "node24", packages: "external", write: false,
  minify: true, legalComments: "none" });
if (result.outputFiles.length !== 1) throw Error("AI_EDGE_BUILD_OUTPUT_INVALID");
const raw = result.outputFiles[0].contents;
await mkdir(output, { recursive: false });
await writeFile(resolve(output, "remote-edge.mjs"), raw, { flag: "wx" });
process.stdout.write(JSON.stringify({ output, bytes: raw.length, sha256: createHash("sha256").update(raw).digest("hex") }) + "\n");
