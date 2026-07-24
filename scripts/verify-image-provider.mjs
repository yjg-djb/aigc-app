import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(scriptsDir, "..", ".env.local");
if (!existsSync(envPath)) throw new Error(".env.local is missing");

const env = Object.fromEntries(
  readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .filter(line => /^[A-Z0-9_]+=/.test(line))
    .map(line => {
      const separator = line.indexOf("=");
      return [line.slice(0, separator), line.slice(separator + 1)];
    }),
);

if (env.IMAGE_AI_PROVIDER !== "doubao") throw new Error("IMAGE_AI_PROVIDER is not set to doubao");
if (!env.DOUBAO_API_KEY) throw new Error("DOUBAO_API_KEY is missing");

const response = await fetch(env.DOUBAO_IMAGE_ENDPOINT, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${env.DOUBAO_API_KEY}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: env.DOUBAO_IMAGE_MODEL,
    prompt: "Premium photorealistic silver ring product photography, clean studio background, centered composition, realistic materials, no text, no logo, no watermark.",
    response_format: "url",
    size: env.DOUBAO_IMAGE_SIZE || "2K",
    stream: false,
    watermark: false,
  }),
});

const payload = await response.json();
if (!response.ok) throw new Error(payload?.error?.message || payload?.message || `HTTP ${response.status}`);
if (!payload?.data?.[0]?.url) throw new Error("Doubao returned no image URL");

console.log(`Doubao live generation OK; model=${payload.model || env.DOUBAO_IMAGE_MODEL}; output=url`);
