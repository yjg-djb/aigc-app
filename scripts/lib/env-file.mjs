import { readFileSync } from "node:fs";

export function parseEnvSource(source) {
  const values = new Map();

  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const separator = line.indexOf("=");
    if (separator < 1) continue;

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      value.length >= 2
      && ((value.startsWith('"') && value.endsWith('"'))
        || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }

  return values;
}

export function readEnvFile(path) {
  return parseEnvSource(readFileSync(path, "utf8"));
}

export function projectRefFromSupabaseUrl(value) {
  try {
    const url = new URL(value);
    const match = url.hostname.match(/^([a-z0-9]{20})\.supabase\.co$/u);
    return url.protocol === "https:" && match ? match[1] : "";
  } catch {
    return "";
  }
}
